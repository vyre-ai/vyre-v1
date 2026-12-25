// Settings > Sign-in and devices > Add your iPhone: what the person sees at each moment, and what the computer tells the server when.
import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { PhoneWindow } from "./AddPhone.tsx";
import { AddPhoneFlow, scanLink } from "./add-phone-flow.ts";
import type { Phase } from "./add-phone-flow.ts";

/** A server that answers scan_* from a script; the clock moves only when the test moves it. */
function server() {
  const calls: Array<[string, Record<string, unknown>]> = [];
  const clock = { now: 1_000_000 };
  let made = 0;
  const box: { status: Record<string, unknown>; approve: Record<string, unknown> | Error } = {
    status: { state: "waiting" },
    approve: { state: "approved" },
  };
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    calls.push([cap, input as Record<string, unknown>]);
    if (cap === "identity.scan_start") {
      made++;
      return { scanId: `scan${made}`, secret: `secret${made}`, expiresAt: clock.now + 60_000 };
    }
    if (cap === "identity.scan_status") return box.status;
    if (cap === "identity.scan_approve") {
      if (box.approve instanceof Error) throw box.approve;
      return box.approve;
    }
    return { ok: true };
  };
  const flow = new AddPhoneFlow(
    call,
    () => clock.now,
    () => "n",
  );
  const named = (cap: string) => calls.filter(([c]) => c === cap).map(([, i]) => i);
  return { flow, calls, clock, box, named };
}
const claimed = { state: "claimed", deviceName: "Dana's iPhone" };
async function atNumber() {
  const t = server();
  await t.flow.start();
  t.box.status = claimed;
  await t.flow.tick();
  return t;
}

test("the code counts down and is replaced when it runs out unscanned", async () => {
  const t = server();
  await t.flow.start();
  t.clock.now += 20_000;
  await t.flow.tick();
  assert.equal((t.flow.snapshot() as { left: number }).left, 40);
  t.clock.now += 40_000;
  await t.flow.tick();
  const now = t.flow.snapshot() as Extract<Phase, { kind: "code" }>;
  assert.deepEqual([now.kind, now.secret, now.left], ["code", "secret2", 60]);
});

test("a code the server says ran out, unscanned, is replaced without a word", async () => {
  const t = server();
  await t.flow.start();
  t.box.status = { state: "ended", reason: "expired" };
  await t.flow.tick();
  assert.equal((t.flow.snapshot() as { secret: string }).secret, "secret2");
});

test("after a scan the code is not replaced, however long the person takes", async () => {
  const t = await atNumber();
  t.clock.now += 90_000;
  await t.flow.tick();
  assert.equal(t.flow.snapshot().kind, "number");
  assert.equal(t.named("identity.scan_start").length, 1);
});

test("nothing is sent on the first digit; the second one sends both", async () => {
  const t = await atNumber();
  await t.flow.type("4");
  assert.equal(t.named("identity.scan_approve").length, 0);
  await t.flow.type("47");
  assert.deepEqual(t.named("identity.scan_approve"), [
    { scanId: "scan1", number: "47", idempotencyKey: "scan-ok-scan1-47" },
  ]);
  assert.deepEqual(t.flow.snapshot(), { kind: "in", deviceName: "Dana's iPhone" });
});

test("the number is sent once, however fast the keys come", async () => {
  const t = await atNumber();
  await Promise.all([t.flow.type("47"), t.flow.type("48")]);
  assert.equal(t.named("identity.scan_approve").length, 1);
});

test("letters are not a number", async () => {
  const t = await atNumber();
  await t.flow.type("a4b");
  assert.equal((t.flow.snapshot() as { digits: string }).digits, "4");
});

test("a wrong number ends the try", async () => {
  const t = await atNumber();
  t.box.approve = { state: "ended", reason: "wrong_number" };
  await t.flow.type("12");
  assert.deepEqual(t.flow.snapshot(), { kind: "ended", why: "wrong_number" });
});

test("a number that did not arrive can be typed again", async () => {
  const t = await atNumber();
  t.box.approve = new Error("offline");
  await t.flow.type("47");
  const after = t.flow.snapshot() as Extract<Phase, { kind: "number" }>;
  assert.deepEqual([after.digits, after.sending], ["", false]);
  assert.ok(after.error);
});

test("closing ends the code on the server", async () => {
  const t = server();
  await t.flow.start();
  await t.flow.close();
  assert.deepEqual(t.named("identity.scan_cancel"), [{ scanId: "scan1", idempotencyKey: "scan-end-scan1" }]);
});

test("closing while the code is still being made ends it as soon as it arrives", async () => {
  const t = server();
  const starting = t.flow.start();
  await t.flow.close();
  await starting;
  assert.equal(t.named("identity.scan_cancel").length, 1);
  assert.equal(t.flow.snapshot().kind, "making");
});

test("an answer about a code that was replaced changes nothing", async () => {
  const t = server();
  await t.flow.start();
  t.box.status = claimed;
  const late = t.flow.tick();
  await t.flow.start();
  await late;
  assert.equal(t.flow.snapshot().kind, "code");
});

test("the picture's text is the address, the secret, then the computer's key", () => {
  assert.equal(scanLink("https://northwind.vyre.run/", "abc"), "https://northwind.vyre.run/#scan=abc");
  assert.equal(scanLink("https://a.vyre.run", "abc", "KEY"), "https://a.vyre.run/#scan=abc&box=KEY");
});

const shown = (phase: Phase): string =>
  renderToStaticMarkup(
    <PhoneWindow
      phase={phase}
      link="https://a.vyre.run/#scan=s"
      onType={() => {}}
      onAgain={() => {}}
      onClose={() => {}}
    />,
  ).replaceAll("<!-- -->", "");

test("the window asks for the number and never offers a button that lets the phone in", () => {
  const out = shown({
    kind: "number",
    scanId: "s",
    deviceName: "<b>x</b>",
    expiresAt: 1,
    digits: "",
    sending: false,
    error: "",
  });
  assert.ok(out.includes("Type the number your iPhone shows") && out.includes("Not me"));
  assert.ok(!out.includes("Let it in"));
  assert.ok(!out.includes("<b>x</b>"), "a phone's own name is only text");
});

test("each way it can end says that nothing was let in and offers a new code", () => {
  for (const why of ["wrong_number", "second_phone", "expired", "cancelled"] as const) {
    const out = shown({ kind: "ended", why });
    assert.ok(out.includes("Nothing was let in.") && out.includes("Show a new code"), why);
  }
  assert.ok(shown({ kind: "ended", why: "second_phone" }).includes("Another phone scanned that code"));
});
