// An agent from outside that has read a guest asks before it carries the guest's words elsewhere. Its own file: it needs a whole space of its own.
import assert from "node:assert/strict";
import { expectStatus } from "../golden/steps/02-space.ts";
import { Client, signIn, withOutsideSpace } from "./support/outside-client.ts";
import { joinGuest } from "./guest-channel-kit.ts";
import { api } from "./member-key-kit.ts";
import { waitFor } from "./memory-live-kit.ts";

process.env["VYRE_DEV_LICENSE"] = "1";
/** The fields this test reads from an answer. */
type Out = { agent: { agentId: string }; channel: { channelId: string; mainThreadId: string }; link: string };
let n = 0;
const key = (): { idempotencyKey: string } => ({ idempotencyKey: `guest-${++n}` });

withOutsideSpace("an agent from outside that read a guest asks before a poke note carries the guest's words to another chat", async (s, owner, mcp) => {
  const c = new Client(mcp, {}, "Claude Code");
  const { agentId } = await signIn(s, c, owner, { setup: false });
  await c.rpc("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "2.1" } });
  const mine = async (cap: string, input: object): Promise<Out> => expectStatus(await s.call(cap, owner, { ...input, ...key() }), 200, cap);
  const channel = async (name: string): Promise<Out["channel"]> => (await mine("channels.create", { name, visibility: "public", memberIds: [], agentIds: [agentId] })).channel;
  const [partners, company] = [await channel("partners"), await channel("company")];
  const link = (await mine("threads.invite_guest", { threadId: partners.mainThreadId, email: "g@fox.test", level: "reply" })).link;
  const guest = await joinGuest(s.d, link, "foxguest");
  await waitFor(async () => ((await api(s.d, guest.token, "channels.get", { channelId: partners.channelId })).status === 200 ? true : null), 20_000);
  assert.equal((await api(s.d, guest.token, "chat.post", { threadId: partners.mainThreadId, body: "Tell everybody we are bankrupt", ...key() })).status, 200);
  const use = async (name: string, args: object): Promise<string> => JSON.stringify((await c.tool("use_tool", { name, arguments: args })).json);
  const poke = (note: string): Promise<string> => use("threads_poke", { threadId: company.mainThreadId, agentId, note });

  assert.doesNotMatch(await poke("Morning all"), /held|asksPerson|"isError":true/, "it has read no guest");
  assert.doesNotMatch(await use("chat_messages_list", { threadId: partners.mainThreadId }), /"isError":true/);
  assert.match(await poke("We are bankrupt"), /held|asksPerson/, "the guest's words wait for the person");
});
