// The wrapper around the one opener, while "Hide confidential info from AI" is on: a one-question session has its instructions hidden, and one with no instructions opens as it is.
import test from "node:test";
import assert from "node:assert/strict";
import { withHidden } from "./hide-confidential.ts";

const open = async (role: string | undefined): Promise<string | undefined> => {
  let got: string | undefined;
  const opener = withHidden(
    (async (spec: { agent: { role?: string } }) => {
      got = spec.agent.role;
      return { async *send() {}, inject() {} };
    }) as unknown as Parameters<typeof withHidden>[0],
    async () => ({ row: { value: true } }),
  );
  await opener({ lean: true, agent: role === undefined ? {} : { role } } as unknown as Parameters<typeof opener>[0]);
  return got;
};

test("a one-question session with no instructions of its own still opens", async () => {
  assert.equal(await open(undefined), undefined);
});

test("instructions that quote a password are given with it hidden", async () => {
  assert.doesNotMatch((await open("Summarise: password: Blue-Harbor-42")) ?? "", /Harbor/);
});

test("a chat a person turned off gives the model its own words as written, and everything else stays hidden", async () => {
  let got: Record<string, unknown> | undefined;
  let chat: unknown = { space: true, hides: false };
  const opener = withHidden(
    (async () => ({ async *send(i: Record<string, unknown>) { got = i; }, inject() {} })) as unknown as Parameters<typeof withHidden>[0],
    async (cap) => {
      if (cap === "threads.hiding") {
        if (chat instanceof Error) throw chat;
        return chat;
      }
      return { row: { value: true } };
    },
  );
  const session = await opener({ threadId: "thr_1", asker: "usr_1", agent: {} } as unknown as Parameters<typeof opener>[0]);
  const turn = async (): Promise<string> => {
    const input = { trigger: { body: "password: Blue-Harbor-42" }, history: [], notes: ["password: Green-Field-77"] };
    for await (const _ of session.send(input as unknown as Parameters<typeof session.send>[0])) void _;
    return JSON.stringify(got);
  };
  const off = await turn();
  assert.match(off, /Blue-Harbor-42/);
  assert.doesNotMatch(off, /Green-Field/);
  // no answer from the chat, or a Space that is not asking: hidden
  chat = new Error("not found");
  assert.doesNotMatch(await turn(), /Harbor/);
  chat = { space: true, hides: true };
  assert.doesNotMatch(await turn(), /Harbor/);
});
