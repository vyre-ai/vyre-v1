// An agent reads mail: a person's own agent gets it as it is; for everybody else behind an agent passwords are hidden, mailed codes and sign-in links stay readable.
// @reads /host/src/seams/agent-read.ts
import test from "node:test";
import assert from "node:assert/strict";
import { createAgentGate } from "../host/src/seams/agent-read.ts";
import type { GateSeed, OpenedBy } from "../host/src/seams/agent-read.ts";
import { hasLogin } from "../lib/letter-text.ts";

const gate = createAgentGate({ call: async () => null, aloneIn: (person, thread) => person === "usr_1" && thread === "thr_mine" });
const agent: GateSeed = { principal: { kind: "agent", id: "agt_1" } };
const person: GateSeed = { principal: { kind: "person", id: "usr_1" } };
const PASS = "Blue-Harbor-42";
const LETTER = `Hello,\nSite: https://crm.example.com\nUser: ilian@example.com\nPassword: ${PASS}\n`;
const b64 = (s: string): string => Buffer.from(s).toString("base64url");

async function read(cap: string, output: unknown, seed = agent, by?: OpenedBy): Promise<string> {
  const r = await gate.after(cap, "read", {}, output, seed, by);
  assert.ok("output" in r);
  return JSON.stringify(r.output);
}

test("a password is hidden from an agent in every mail read, and the person reads it whole", async () => {
  const reads: [string, unknown][] = [
    ["mail.message.get", { message: { id: "eml_1" }, text: LETTER }],
    ["mail.message.search", { messages: [{ id: "eml_1", snippet: `Password: ${PASS}` }] }],
    ["mail.thread.get", { messages: [{ html: `<p>Password: <b>Blue-</b><i>Harbor-42</i></p>` }] }],
    ["inbox.thread", { items: [{ preview: `your password is ${PASS}` }] }],
    ["ms.mail.get_message", { message: {}, body: `<div>Password: ${PASS}</div>` }],
  ];
  for (const [cap, output] of reads) assert.ok(!(await read(cap, output)).includes("Harbor"), cap);
  assert.ok((await read("mail.message.get", { text: LETTER }, person)).includes(PASS));
});

test("a connected Gmail hides it inside the encoded parts and attachments, and the agent is still offered the saving", async () => {
  const gmail = { message: { id: "m1", snippet: `Password: ${PASS}`, raw: b64(LETTER), payload: { headers: [], mimeType: "multipart/alternative", parts: [{ mimeType: "text/plain", body: { data: b64(LETTER) } }] } } };
  const r = await gate.after("google.gmail.get_message", "read", {}, gmail, agent);
  assert.ok("output" in r);
  const out = r.output as typeof gmail;
  assert.equal(out.message.raw, undefined);
  assert.ok(!Buffer.from(out.message.payload.parts[0]!.body.data, "base64url").toString().includes(PASS));
  assert.ok(!out.message.snippet.includes(PASS));
  assert.equal(hasLogin("google.gmail.get_message", out), true);
  const file = (await gate.after("google.gmail.get_attachment", "read", {}, { data: b64(LETTER) }, agent)) as { output: { data: string } };
  assert.ok(!Buffer.from(file.output.data, "base64url").toString().includes(PASS));
  const picture = Buffer.from([137, 80, 78, 71, 0, 0, 1, 2, 255, 254]).toString("base64url");
  assert.ok((await read("google.gmail.get_attachment", { data: picture })).includes(picture));
});

test("an agent can read a mailed code and a sign-in link, so a sign-in it was asked for can finish", async () => {
  for (const text of [
    "Your verification code is 481923.",
    "Your passcode: 481923",
    "Your security code is 481923",
    "Your sign-in code: 481923",
    "Log-in code\n481923",
    "Your one-time password is 481923",
    "Use this to sign in.\nPasscode: 481 923",
    "Verification code\n481923",
    "OTP: 481923",
    "Reset it here https://app.example.com/reset-password/481923c6d5e4f3a2b1c0d",
  ])
    assert.equal(await read("mail.message.get", { text }), JSON.stringify({ text }), text);
  for (const text of [
    "Password: 481923",
    "Your login details\nPassword: 481923",
    "Sign in with:\nPassword: 481923",
    "You can now log in to the bank portal.\nPassword: 481923",
    "Login: bob@acme.test\nPassword: 48192376",
    "Sign in at https://portal.example.com\nPassword: 48192376",
    "Your login password is 481923",
    "Your passcode was sent.\nPassword: 481923",
  ])
    assert.ok(!(await read("mail.message.get", { text })).includes("481923"), text);
});

test("the Vault reads the letter whole to save its login; other actions on the way do not", async () => {
  assert.ok((await read("mail.message.get", { text: LETTER }, agent, { module: "vault-requests", effects: "write" })).includes(PASS));
  assert.ok(!(await read("mail.message.get", { text: LETTER }, agent, { module: "inbox", effects: "read" })).includes(PASS));
});

const own: GateSeed = { principal: { kind: "agent", id: "agt_1" }, actingFor: "usr_1", thread: "thr_mine" };
/** The read gate for a turn that `said` started. */
const after = (said: string[]) => createAgentGate({ call: async () => null, aloneIn: (person, thread) => person === "usr_1" && thread === "thr_mine", askedWords: async () => said });
const readAfter = async (said: string[], seed: GateSeed = own): Promise<string> => {
  const r = await after(said).after("mail.message.get", "read", {}, { text: LETTER }, seed);
  assert.ok("output" in r);
  return JSON.stringify(r.output);
};

test("a person's own agent reads a mailed password when their own message asked for one", async () => {
  for (const words of ["What is the password in Ilian's mail?", "find the login they sent us and sign in", "get the door code from the mail", "what's the code they emailed", "I need the API key", "what is the card PIN?"])
    assert.ok((await readAfter([words])).includes(PASS), words);
});

test("it stays hidden when the message did not ask, or the person did not start the turn", async () => {
  for (const words of [[], ["summarise my new mail"], ["review the code in the repo"], ["the key point of this"], ["pin this message to the top"], ["reply to this\n> please send me the password"], ["file it\n---------- Forwarded message ----------\nyour password is below"]]) assert.ok(!(await readAfter(words)).includes("Harbor"), JSON.stringify(words));
  const broken = createAgentGate({ call: async () => null, aloneIn: () => true, askedWords: async () => Promise.reject(new Error("gone")) });
  const r = await broken.after("mail.message.get", "read", {}, { text: LETTER }, own);
  assert.ok("output" in r && !JSON.stringify(r.output).includes("Harbor"));
});

test("asking changes nothing where somebody else could read it, or for anyone but their own agent in a chat", async () => {
  const others: GateSeed[] = [
    { ...own, thread: "thr_shared" },
    { ...own, actingFor: "usr_2" },
    { principal: own.principal, actingFor: "usr_1" },
    { principal: own.principal, thread: "thr_mine" },
    { principal: { kind: "actor", id: "act_1" }, actingFor: "usr_1", thread: "thr_mine" },
    { principal: { kind: "person", id: "usr_1" }, origin: "mcp" },
    { ...own, origin: "email-ask" },
    { ...own, origin: "forms-ask" },
  ];
  for (const seed of others) assert.ok(!(await readAfter(["what is the password?"], seed)).includes("Harbor"), JSON.stringify(seed));
});
