// A TV on a booted daemon, over its own address: it gets a code, an admin lets it in, and from then on it counts only the lists its slides name, until Stop.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { bootHour, invite, join } from "./support/member-hour.ts";
import type { Hour } from "./support/member-hour.ts";

let h: Hour;
let keys = 0;
const key = () => `tvs-${++keys}`;
const own = (cap: string, input: Record<string, unknown> = {}) => h.owner.call(cap, input) as Promise<{ id: string; suggestionId: string }>;

const at = (): string => `http://127.0.0.1:${h.d.port}`;
const start = async (): Promise<{ code: string; secret: string }> =>
  (await fetch(`${at()}/tv/start`, { method: "POST" })).json() as Promise<{ code: string; secret: string }>;
interface Shown {
  state: string;
  slides?: Array<{ number?: string; figure?: { known: boolean; value?: number } }>;
}
const ask = async (secret: string): Promise<Shown> => {
  await h.d.hooks!.pump();
  return (await fetch(`${at()}/tv/slides`, { headers: { "x-tv-key": secret } })).json() as Promise<Shown>;
};

async function list(type: string, rows: number): Promise<void> {
  await own("schema.apply", {
    idempotencyKey: key(),
    ops: [{ op: "type.create", type, def: { title: type, plural: `${type}s`, icon: "table", titleField: "name", fields: [{ key: "name", type: "text", title: "Name" }] } }],
  });
  for (let i = 0; i < rows; i++) await own("records.create", { idempotencyKey: key(), type, fields: { name: `${type}${i}` } });
}
async function numberOf(name: string, type: string, keeper?: string): Promise<void> {
  const s = await own("numbers.suggest", { idempotencyKey: key(), name, sentence: "How many", rule: { kind: "records", type }, ...(keeper ? { keeper } : {}) });
  await own("numbers.approve", { idempotencyKey: key(), name, suggestionId: s.suggestionId });
}
const agent = async (name: string): Promise<string> =>
  ((await h.owner.call("agents.create", { idempotencyKey: key(), name })) as { agent: { agentId: string } }).agent.agentId;
const slide = (number: string) => own("tv.add", { idempotencyKey: key(), slide: { kind: "number", number } });

before(async () => {
  h = await bootHour("tv-screen");
  await list("booking", 3);
  await list("refund", 2);
  await numberOf("booked", "booking");
  await numberOf("refunds", "refund");
}, { timeout: 120_000 });
after(async () => {
  await h.stop();
});

test("a TV with only words and a clock shows them once it is let in", async () => {
  await own("tv.add", { idempotencyKey: key(), slide: { kind: "text", text: "Welcome" } });
  const tv = await start();
  assert.equal((await ask(tv.secret)).state, "waiting");
  const { id } = await own("tv.pair", { idempotencyKey: key(), code: tv.code });
  const on = await ask(tv.secret);
  assert.equal(on.state, "on", JSON.stringify(on));
  assert.equal(on.slides!.length, 1);
  await own("tv.stop", { idempotencyKey: key(), id });
});

test("it counts the lists its slides name, follows the slides, and goes dark on Stop", async () => {
  await slide("booked");
  const tv = await start();
  const { id } = await own("tv.pair", { idempotencyKey: key(), code: tv.code });
  const figure = async (name: string) => (await ask(tv.secret)).slides!.find((s) => s.number === name)?.figure;
  assert.equal((await figure("booked"))?.value, 3);
  // the admin adds a slide for another list: the TV may count it from then on
  const second = await slide("refunds");
  assert.equal((await figure("refunds"))?.value, 2);
  const service = `svc_${id.slice(4).replaceAll("-", "")}`;
  const holds = async () => JSON.stringify((await own("access.shares_of", { resource: { type: "record_type", id: "refund" } })));
  assert.match(await holds(), new RegExp(service));
  await own("tv.remove", { idempotencyKey: key(), id: second.id });
  await h.d.hooks!.pump();
  assert.doesNotMatch(await holds(), new RegExp(service), "the list no slide names any more is taken back");
  await own("tv.stop", { idempotencyKey: key(), id });
  assert.deepEqual(await ask(tv.secret), { state: "off" });
  assert.deepEqual(await ask("0".repeat(64)), { state: "off" });
});

test("the television's own page shows the code, then the slides once an admin types it, and a new code after Stop", { timeout: 90_000 }, async () => {
  await slide("booked");
  const require = createRequire(fileURLToPath(new URL("../package.json", import.meta.url)));
  const browser = await require("playwright-core").chromium.launch({ args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const errors: string[] = [];
    page.on("console", (m: { type(): string; text(): string }) => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", (e: Error) => errors.push(String(e)));
    const reads = async (re: RegExp) => {
      // what is up now: the slide that is fading out does not count
      await page.waitForFunction((source: string) => new RegExp(source).test((document.querySelector<HTMLElement>(".sc:not(.out)")?.innerText ?? "").replace(/\s+/g, " ")), re.source, { timeout: 30_000 });
    };
    await page.goto(`${at()}/tv`);
    await reads(/Type this code in Vyre\. Then this TV turns on\./);
    const code = (await page.locator(".cd").innerText()).replace(/\s/g, "");
    assert.match(code, /^[A-HJ-NP-Z]{4}$/);
    if (process.env.TV_SHOT) {
      await page.waitForTimeout(1_000);
      await page.screenshot({ path: `${process.env.TV_SHOT}-code.png` });
    }
    const { id } = await own("tv.pair", { idempotencyKey: key(), code });
    assert.deepEqual(((await own("tv.show")) as unknown as { screens: string[] }).screens, [id]);
    await h.d.hooks!.pump();
    await reads(/Welcome|booked/i);
    // pictures to look at beside the approved screen, in light and dark
    const shot = async (name: string): Promise<void> => {
      if (!process.env.TV_SHOT) return;
      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        await page.waitForTimeout(1_000);
        await page.screenshot({ path: `${process.env.TV_SHOT}-${name}-${scheme}.png` });
      }
    };
    await shot("slide");
    await own("tv.stop", { idempotencyKey: key(), id });
    await reads(/Type this code in Vyre/);
    assert.doesNotMatch(await page.locator("body").innerText(), /Welcome|booked/i);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
});

test("a second admin's TV counts the lists their role lets them read", { timeout: 120_000 }, async () => {
  const bea = h.person("Bea", "bea", "bea@firm.test", "correct horse battery 7");
  await join(h, bea, await invite(h, bea.email), { device: "web" });
  const roles = ((await own("access.roles.list")) as unknown as { roles: Array<{ id: string; name: string }> }).roles;
  await own("access.roles.assign", { idempotencyKey: key(), subject: { kind: "person", id: bea.personId }, roleId: roles.find((r) => r.name === "Admin")!.id });
  await slide("booked");
  assert.equal(((await bea.call("numbers.value", { name: "booked" })) as unknown as { value: number }).value, 3, "Bea reads it in the app");
  const tv = await start();
  const { id } = (await bea.call("tv.pair", { idempotencyKey: key(), code: tv.code })) as unknown as { id: string };
  const figure = (await ask(tv.secret)).slides!.find((s) => s.number === "booked")?.figure;
  assert.equal(figure?.value, 3, JSON.stringify(figure));
  await own("tv.stop", { idempotencyKey: key(), id });
});

test("closing a list takes its number off a TV that is already on, and off one let in afterwards", async () => {
  await slide("refunds");
  const refunds = async (secret: string) => (await ask(secret)).slides!.find((s) => s.number === "refunds")?.figure;
  const first = await start();
  const a = await own("tv.pair", { idempotencyKey: key(), code: first.code });
  assert.equal((await refunds(first.secret))?.value, 2);
  await own("access.audience_set", { idempotencyKey: key(), resource: { type: "record_type", id: "refund" }, audience: "added" });
  assert.equal((await refunds(first.secret))?.known, false);
  const later = await start();
  const b = await own("tv.pair", { idempotencyKey: key(), code: later.code });
  assert.equal((await refunds(later.secret))?.known, false);
  await own("tv.stop", { idempotencyKey: key(), id: a.id });
  await own("tv.stop", { idempotencyKey: key(), id: b.id });
});

test("a TV page that is turned away for minutes on end takes its numbers down", { timeout: 90_000 }, async () => {
  const require = createRequire(fileURLToPath(new URL("../package.json", import.meta.url)));
  const browser = await require("playwright-core").chromium.launch({ args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.clock.install();
    await page.goto(`${at()}/tv`);
    await page.waitForSelector(".cd");
    const code = (await page.locator(".cd").innerText()).replace(/\s/g, "");
    const { id } = await own("tv.pair", { idempotencyKey: key(), code });
    await h.d.hooks!.pump();
    await page.clock.fastForward(5_000);
    await page.waitForFunction(() => /Welcome/.test(document.body.innerText));
    await page.route("**/tv/slides", (r: { fulfill(o: unknown): Promise<void> }) => r.fulfill({ status: 429, body: "{}" }));
    // one refusal is a busy moment: the slides stay
    await page.clock.fastForward(11_000);
    assert.match(await page.locator("body").innerText(), /Welcome|booked/i);
    for (let i = 0; i < 4; i++) await page.clock.fastForward(60_000);
    await page.waitForFunction(() => !/Welcome|booked/i.test(document.body.innerText), undefined, { polling: 100 });
    await own("tv.stop", { idempotencyKey: key(), id });
  } finally {
    await browser.close();
  }
});

test("on the television, a number with a goal that goes up takes the screen, then the slide shows the new figure", { timeout: 90_000 }, async () => {
  await list("demo", 2);
  await numberOf("demos", "demo", await agent("Mira"));
  await own("tv.add", { idempotencyKey: key(), slide: { kind: "number", number: "demos", goal: 5 } });
  const require = createRequire(fileURLToPath(new URL("../package.json", import.meta.url)));
  const browser = await require("playwright-core").chromium.launch({ args: ["--no-sandbox"] });
  try {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const errors: string[] = [];
    page.on("console", (m: { type(): string; text(): string }) => m.type() === "error" && errors.push(m.text()));
    page.on("pageerror", (e: Error) => errors.push(String(e)));
    await page.clock.install();
    await page.goto(`${at()}/tv`);
    await page.waitForSelector(".cd");
    const code = (await page.locator(".cd").innerText()).replace(/\s/g, "");
    const { id } = await own("tv.pair", { idempotencyKey: key(), code });
    await h.d.hooks!.pump();
    await page.clock.fastForward(5_000);
    await page.waitForFunction(() => document.querySelector(".sc") !== null && !document.querySelector(".cd"), undefined, { polling: 100 });
    assert.equal(await page.locator(".win").count(), 0, "the first figures are not a win");
    for (let i = 0; i < 8 && !/demos/i.test(await page.locator(".sc:not(.out)").innerText()); i++) await page.clock.fastForward(12_000);
    const face = await page.locator(".sc:not(.out) .fc svg").boundingBox();
    assert.ok(face && face.width > 200, `the keeper's face stands large beside its number: ${JSON.stringify(face)}`);
    await own("records.create", { idempotencyKey: key(), type: "demo", fields: { name: "Harbor Dental" } });
    await h.d.hooks!.pump();
    await page.clock.fastForward(11_000);
    await page.waitForSelector(".win");
    const said = (await page.locator(".win").innerText()).replace(/\s+/g, " ");
    assert.match(said, /Demos went up\. Now 3\. Two to go\./i);
    assert.doesNotMatch(await page.locator("body").innerText(), /Harbor/, "no name of a customer");
    if (process.env.TV_SHOT) {
      await new Promise((ok) => setTimeout(ok, 1500));
      await page.screenshot({ path: `${process.env.TV_SHOT}-win.png` });
    }
    await page.clock.fastForward(6_000);
    await page.clock.fastForward(1_000);
    await page.waitForFunction(() => !document.querySelector(".win"), undefined, { polling: 100 });
    assert.match(await page.locator(".sc:not(.out)").innerText(), /3[\s\S]*demos/i);
    assert.deepEqual(errors, []);
    await own("tv.stop", { idempotencyKey: key(), id });
  } finally {
    await browser.close();
  }
});

test("a stranger who keeps asking for codes is told to wait", async () => {
  let last = 200;
  for (let i = 0; i < 12 && last !== 429; i++) last = (await fetch(`${at()}/tv/start`, { method: "POST" })).status;
  assert.equal(last, 429);
  // somebody else, further down the same proxy, is not held back by that stranger
  const other = await fetch(`${at()}/tv/start`, { method: "POST", headers: { "x-forwarded-for": "203.0.113.9" } });
  assert.equal(other.status, 200);
});
