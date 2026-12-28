// Counts the questions a page asks the server when it opens. Real daemon, real app export, real Chromium.
// Each page must stay at or below 12 questions, ask none twice, open in at most two rounds, and still show the same content.
import type { TestContext } from "node:test";
import test from "node:test";
import assert from "node:assert/strict";
import type { Page, Request } from "playwright-core";
import { bootFreshSpace, claimOnEdge, edge } from "./real-app-harness.test.ts";

interface Hit {
  cap: string;
  method: string;
  input: string;
  start: number;
  end: number | null;
}

const STATIC = /\.(js|mjs|css|woff2?|ttf|png|svg|ico|map|html)(\?|$)/;
const MAX_REQUESTS = 12;
const MAX_ROUNDS = 2;

function normalInput(raw: string | null): string {
  if (!raw) return "";
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    return raw;
  }
  if (value && typeof value === "object" && !Array.isArray(value)) {
    const copy = { ...(value as Record<string, unknown>) };
    delete copy["idempotencyKey"];
    return JSON.stringify(copy);
  }
  return raw;
}

async function measure(t: TestContext): Promise<void> {
  const dist = process.env["VYRE_APP_DIST"];
  if (!dist) return t.skip("VYRE_APP_DIST is not set");
  const { chromium } = await import("playwright-core");
  const space = await bootFreshSpace();
  const web = await edge(dist, space.url);
  const browser = await chromium.launch({ args: ["--no-sandbox"] });
  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: "reduce" });
    const page: Page = await context.newPage();
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(claimOnEdge(space.claim ?? "", web.origin), { waitUntil: "load" });
    await page.getByTestId("claim-name").fill("Olivia Owner");
    await page.getByTestId("claim-username").fill("olivia");
    await page.getByTestId("claim-password").fill("fixture password 123");
    await page.getByTestId("claim-confirm").fill("fixture password 123");
    await page.getByTestId("claim-next").click();
    await page.getByTestId("claim-create").click();
    await page.waitForFunction(() => localStorage.getItem("vyre.session.v1") !== null, undefined, { timeout: 30_000 });
    const token = await page.evaluate(() => {
      const raw = localStorage.getItem("vyre.session.v1");
      if (!raw) return "";
      const saved = JSON.parse(raw) as { sessions?: Record<string, { token?: string }> };
      return saved.sessions?.[location.origin]?.token ?? "";
    });
    assert.ok(token, "claimed owner has a token");
    const api = async (cap: string, data: Record<string, unknown>): Promise<Record<string, unknown>> => {
      const r = await context.request.post(`${web.origin}/v1/${cap.replaceAll(".", "/")}`, {
        headers: { authorization: `Bearer ${token}` },
        data,
      });
      assert.equal(r.status(), 200, `${cap}: ${await r.text()}`);
      const body = (await r.json()) as { data?: Record<string, unknown> };
      return body.data ?? {};
    };
    const agent = await api("agents.create", {
      name: "Robin Helper",
      role: "Chief of Staff",
      sharing: "me",
      idempotencyKey: "pr-agent",
    });
    const agentId = (agent["agent"] as { agentId?: string } | undefined)?.agentId;
    assert.ok(agentId, "agent made");
    await api("agents.set_chief", { agentId, idempotencyKey: "pr-agent-chief" });
    const chat = await api("chat.start", {
      kind: "chat",
      agentIds: [agentId],
      title: "Welcome",
      first: "Hello",
      idempotencyKey: "pr-chat",
    });
    const chatId = (chat["thread"] as { threadId?: string } | undefined)?.threadId;
    assert.ok(chatId, "chat made");
    const project = await api("projects.create", {
      type: "project",
      title: "Release plan",
      idempotencyKey: "pr-project",
    });
    const projectId = project["projectId"] as string | undefined;
    assert.ok(projectId, "project made");

    let hits: Hit[] = [];
    const live = new Map<Request, Hit>();
    const started = (req: Request): void => {
      const u = new URL(req.url());
      if (u.origin !== web.origin) return;
      if (STATIC.test(u.pathname) || u.pathname.startsWith("/spaces/") || u.pathname.startsWith("/_expo")) return;
      const cap = u.pathname.startsWith("/v1/")
        ? u.pathname.slice(4).split("/").join(".")
        : u.pathname + u.search;
      const hit: Hit = {
        cap,
        method: req.method(),
        input: normalInput(req.postData()),
        start: performance.now(),
        end: null,
      };
      live.set(req, hit);
      hits.push(hit);
    };
    const ended = (req: Request): void => {
      const hit = live.get(req);
      if (hit && hit.end === null) hit.end = performance.now();
    };
    page.on("request", started);
    page.on("requestfinished", ended);
    page.on("requestfailed", ended);

    const expectVisible = async (label: string, words: readonly string[]): Promise<void> => {
      await page.locator("[data-testid=v2-surface], .v2").first().waitFor({ timeout: 15_000 });
      await page.waitForFunction((wanted: readonly string[]) => wanted.every((w) => document.body.innerText.includes(w)), words, {
        timeout: 15_000,
      });
      const text = (await page.evaluate(() => document.body.innerText)).replace(/\s+/g, " ");
      for (const word of words) assert.ok(text.includes(word), `${label} still shows ${word}: ${text.slice(0, 240)}`);
    };

    // First open keeps what this device remembers for the next visit.
    await page.goto(`${web.origin}/v2`, { waitUntil: "load" });
    await expectVisible("first open", ["Release plan", "Welcome"]);
    await page.waitForLoadState("networkidle", { timeout: 15_000 });

    const report = async (label: string, url: string, words: readonly string[]): Promise<void> => {
      hits = [];
      live.clear();
      const t0 = performance.now();
      if (label === "home") await page.reload({ waitUntil: "load" });
      else await page.goto(url, { waitUntil: "load" });
      await expectVisible(label, words);
      await page.waitForLoadState("networkidle", { timeout: 15_000 });
      const now = performance.now();
      const open = hits.filter((h) => h.end === null);
      assert.deepEqual(
        open.map((h) => h.cap),
        [],
        `${label} left requests open`,
      );
      const sorted = hits.slice().sort((a, b) => a.start - b.start);
      const rounds = new Map<Hit, number>();
      const on = new Map<Hit, string>();
      for (const h of sorted) {
        let r = 1;
        let blocker = "";
        for (const p of sorted) {
          if (p === h || p.end === null || p.start > h.start) continue;
          if (p.end <= h.start) {
            const pr = rounds.get(p) ?? 1;
            if (pr + 1 > r) {
              r = pr + 1;
              blocker = p.cap;
            }
          }
        }
        rounds.set(h, r);
        if (blocker) on.set(h, blocker);
      }
      const maxRound = Math.max(1, ...sorted.map((h) => rounds.get(h) ?? 1));
      const seen = new Map<string, number>();
      for (const h of sorted) {
        const key = `${h.cap} ${h.input}`;
        seen.set(key, (seen.get(key) ?? 0) + 1);
      }
      const dups = [...seen].filter(([, n]) => n > 1);
      const byCap = new Map<string, number>();
      for (const h of sorted) byCap.set(h.cap, (byCap.get(h.cap) ?? 0) + 1);
      const lines: string[] = [];
      lines.push(`=== ${label} (${url}) total=${sorted.length} rounds=${maxRound} ===`);
      lines.push(`caps: ${[...byCap].map(([c, n]) => `${c}x${n}`).join(", ")}`);
      lines.push(`dups: ${dups.length ? dups.map(([k, n]) => `[${n}] ${k}`).join(" | ") : "none"}`);
      sorted.forEach((h, i) => {
        const wait = on.get(h) ? ` waits_for=${on.get(h)}` : "";
        lines.push(
          `${String(i + 1).padStart(2)} r${rounds.get(h)} ${String(Math.round(h.start - t0)).padStart(5)}..${String(Math.round((h.end ?? now) - t0)).padStart(5)} ${h.method} ${h.cap}${wait} ${h.input.slice(0, 180)}`,
        );
      });
      lines.push(`errors: ${errors.length ? errors.join(" | ") : "none"}`);
      const detail = lines.join("\n");
      assert.equal(errors.length, 0, `${label} had page errors:\n${detail}`);
      assert.deepEqual(dups, [], `${label} asked a question twice:\n${detail}`);
      assert.ok(maxRound <= MAX_ROUNDS, `${label} took ${maxRound} rounds, limit is ${MAX_ROUNDS}:\n${detail}`);
      assert.ok(sorted.length <= MAX_REQUESTS, `${label} asked ${sorted.length} questions, limit is ${MAX_REQUESTS}:\n${detail}`);
    };

    await report("home", `${web.origin}/v2`, ["Release plan", "Welcome"]);
    await report("chat", `${web.origin}/v2/c/${chatId}`, ["Welcome", "Hello"]);
    await report("project", `${web.origin}/v2/p/${projectId}`, ["Release plan"]);
  } finally {
    await browser.close();
    web.close();
    await space.stop();
  }
}

test("Home, a chat and a project open within the request and round limits", async (t) => {
  await measure(t);
});
