// Nothing changes for an outside agent (lane f-guest, 13 Nov 2026): Simba (Claude Code) acting for the owner over MCP, in a public channel, in an invite-only channel it is added to, and in one the owner is not in. The table
// is what rc.26 answered before a channel's chat and reply threads moved under the channel for access; it must come back the same, apart from the kind of "not found". VYRE_MATRIX_OUT writes the table as it was read.
import assert from "node:assert/strict";
import fs from "node:fs";
import { expectStatus } from "../golden/steps/02-space.ts";
import { Client, signIn, withOutsideSpace } from "./support/outside-client.ts";

type Json = any; // eslint-disable-line @typescript-eslint/no-explicit-any
const INIT = { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "claude-code", version: "2.1" } };

withOutsideSpace(
  "an outside agent gets the same reads, posts, reply threads and search in a public channel, an invite-only channel it is in, and one it is not in",
  async (s, owner, mcp) => {
    const c = new Client(mcp, {}, "Simba (Claude Code)");
    const { agentId: simba } = await signIn(s, c, owner, { setup: true });
    await c.rpc("initialize", INIT);
    const noah = s.signedIn("usr_noah");
    const mk = async (who: string, name: string, visibility: "public" | "invite", agentIds: string[]) =>
      expectStatus(
        await s.call("channels.create", who, {
          name,
          visibility,
          memberIds: who === owner ? ["usr_noah"] : ["usr_olivia"].slice(0, 0),
          agentIds,
          idempotencyKey: `mx-${name}`,
        }),
        200,
        "channels.create",
      ).channel as Json;
    const chans: Record<string, Json> = {
      "public, agent in it": await mk(owner, "pubin", "public", [simba]),
      "invite, agent in it": await mk(owner, "privin", "invite", [simba]),
      "invite, owner not in it": await mk(noah, "privout", "invite", []),
    };
    const first: Record<string, string> = {},
      reply: Record<string, string> = {};
    for (const [k, ch] of Object.entries(chans)) {
      const who = k === "invite, owner not in it" ? noah : owner;
      const p = expectStatus(
        await s.call("chat.post", who, {
          threadId: ch.mainThreadId,
          body: `zebramark ${k}`,
          idempotencyKey: `mxp-${k}`,
        }),
        200,
        "chat.post",
      );
      first[k] = (p.messageId ?? p.message?.messageId ?? p.message?.id) as string;
      reply[k] = expectStatus(
        await s.call("chat.thread", who, { threadId: ch.mainThreadId, messageId: first[k] }),
        200,
        "chat.thread",
      ).thread.threadId as string;
    }
    const verdict = (r: { json: Json }): string => {
      const text = JSON.stringify(r.json.result ?? r.json.error ?? r.json);
      if (r.json.result?.isError !== true && !r.json.error) return "ok";
      return /((permission|validation|internal)\.[a-z_]+)/.exec(text)?.[1] ?? "error";
    };
    let n = 0;
    const ask = async (thread: string, message: string, replyThread: string, mark: string) => {
      const use = (name: string, args: Json) =>
        c.tool("use_tool", { name, arguments: { idempotencyKey: `mxa-${n++}`, ...args } });
      const answers: Record<string, { json: Json }> = {};
      answers["read.get"] = await use("threads_get", { threadId: thread });
      answers["read.messages"] = await use("chat_messages_list", { threadId: thread });
      answers["post"] = await c.tool("chat_post", { threadId: thread, body: `agent ${n}`, idempotencyKey: `mxa-${n++}` });
      answers["reply.open"] = await use("chat_thread", { threadId: thread, messageId: message });
      answers["reply.get"] = await use("threads_get", { threadId: replyThread });
      answers["reply.post"] = await c.tool("chat_post", {
        threadId: replyThread,
        body: `agent reply ${n}`,
        idempotencyKey: `mxa-${n++}`,
      });
      answers["search"] = await use("chat_history_search", { q: mark });
      return answers;
    };
    const table: Record<string, Record<string, string>> = {};
    for (const [k, ch] of Object.entries(chans)) {
      const answers = await ask(ch.mainThreadId, first[k]!, reply[k]!, `zebramark ${k}`);
      const cell: Record<string, string> = {};
      for (const [call, r] of Object.entries(answers)) cell[call] = verdict(r);
      const found = answers["search"]!;
      if (cell["search"] === "ok" && JSON.stringify(found.json).includes(`zebramark ${k}`)) cell["search"] += "+finds";
      table[k] = cell;
    }
    // a channel the owner is not in answers word for word like one that does not exist, so the answer tells nothing
    const gone = (id: string): string => id.slice(0, -4) + (id.endsWith("zzzz") ? "yyyy" : "zzzz");
    const hidden = "invite, owner not in it";
    const real = chans[hidden]!.mainThreadId as string;
    const said = (answers: Record<string, { json: Json }>) =>
      Object.fromEntries(
        Object.entries(answers)
          .filter(([call]) => call !== "search")
          .map(([call, r]) => [
            call,
            JSON.stringify(r.json.result ?? r.json.error ?? r.json)
              .replace(/traceId[^0-9a-f]+[0-9a-f]+/g, "traceId")
              .replace(/\b(thr|msg|chn)_[A-Za-z0-9]+/g, "$1_"),
          ]),
      );
    assert.deepEqual(
      said(await ask(real, first[hidden]!, reply[hidden]!, "nothing")),
      said(await ask(gone(real), gone(first[hidden]!), gone(reply[hidden]!), "nothing")),
      "a hidden channel answers differently from one that does not exist",
    );
    if (process.env["VYRE_MATRIX_OUT"])
      fs.writeFileSync(process.env["VYRE_MATRIX_OUT"], JSON.stringify(table, null, 1) + "\n");
    // rc.26's answers, except that a refusal is now permission.not_found, and search: chat_history_search became a tool (r42-mcp), so it finds in the channels the agent is in and finds nothing in the one it is not in
    assert.deepEqual(
      table,
      JSON.parse(fs.readFileSync(new URL("./guest.channel.matrix.agent.rc26.json", import.meta.url), "utf8")),
      "the table differs from what rc.26 answered",
    );
  },
);
