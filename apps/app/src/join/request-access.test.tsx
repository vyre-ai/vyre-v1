// The Request to join page: what a person with no account sees when they open a Space's join link.
import test from "node:test";
import assert from "node:assert/strict";
import { createRoot } from "test-renderer";
import { find, flush, installDom, mount, press, textOf, typeInto } from "../../../../ui/src/testing/dom.ts";
import { RequestAccess, requestCodeOf } from "./RequestAccess.tsx";

const SPACE = { spaceName: "Walk Law", role: "Guest", fingerprint: "5600 69b0 24a6 7c66" };
type Sent = { cap: string; input: unknown };

async function open(answer: (cap: string) => unknown, fingerprint = "560069b024a67c66") {
  installDom();
  const sent: Sent[] = [];
  const call = async (cap: string, input: unknown): Promise<unknown> => {
    sent.push({ cap, input });
    const a = answer(cap);
    if (a instanceof Error) throw a;
    return a;
  };
  const root = await mount(createRoot, <RequestAccess code="C8KD-RNDP" fingerprint={fingerprint} call={call} />);
  await flush();
  return { root: root as never, sent };
}
const refused = (code: string): Error => Object.assign(new Error("x"), { code });

test("only the join request address opens the page", () => {
  assert.equal(requestCodeOf("/join/request/C8KD-RNDP"), "C8KD-RNDP");
  assert.equal(requestCodeOf("/join/C8KD-RNDP"), null);
  assert.equal(requestCodeOf("/join/request/c8kd-rndp"), "C8KD-RNDP");
  assert.equal(requestCodeOf("/join/request/short"), null);
  // the form made for a phone address keeps everything in the fragment
  assert.equal(requestCodeOf("/join", "#m=request&c=c8kd-rndp&k=x&fp=ab12cd34"), "C8KD-RNDP");
  assert.equal(requestCodeOf("/join", "#c=C8KD-RNDP&k=x&fp=ab12cd34"), null);
});

test("a person asks to join with a name, an email and a note, and is told what happens next", async () => {
  const { root, sent } = await open((cap) => (cap === "members.join_link.preview" ? SPACE : { ok: true }));
  assert.match(textOf(root), /Join Walk Law/);
  await typeInto(find(root, "request-name"), "Cara Ng");
  await typeInto(find(root, "request-email"), "cara@example.com");
  await typeInto(find(root, "request-note"), "I start Monday");
  await press(find(root, "request-send"));
  await flush();
  assert.deepEqual(sent.at(-1), {
    cap: "members.join_link.request",
    input: { code: "C8KD-RNDP", name: "Cara Ng", email: "cara@example.com", note: "I start Monday" },
  });
  assert.match(textOf(root), /Request sent/);
  assert.equal(find(root, "request-send"), null);
});

test("a link that was turned off or replaced says so and asks for nothing", async () => {
  const { root } = await open(() => refused("auth.invalid_code"));
  assert.match(textOf(root), /This link no longer works/);
  assert.equal(find(root, "request-send"), null);
});

test("a server that is not the one the link names is never sent a name", async () => {
  const { root, sent } = await open(() => SPACE, "0000000000000000");
  assert.match(textOf(root), /does not match/);
  assert.equal(find(root, "request-send"), null);
  assert.equal(sent.length, 1);
});

test("a refused send keeps what was typed and says why", async () => {
  const { root } = await open((cap) => (cap === "members.join_link.preview" ? SPACE : refused("validation.bad_input")));
  await typeInto(find(root, "request-name"), "Cara Ng");
  await typeInto(find(root, "request-email"), "cara@example");
  await press(find(root, "request-send"));
  await flush();
  assert.match(textOf(root), /Check the email address/);
  assert.ok(find(root, "request-send"));
});
