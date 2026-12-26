// Asking an agent in a chat to invite somebody, for the tests of the card and of what happens when it is asked again.
import { modelled, ok, pumped } from "./model-space.ts";
import type { Daemon } from "../../host/src/daemon/daemon.ts";
import type { Who } from "./model-space.ts";

export type Row = Record<string, unknown>;
export type Hold = { id: string; taskId: string } & Row;
export type Model = Parameters<Parameters<typeof modelled>[0]>[3];
/** An invitation link as the Space makes it, at its own address or through the relay. */
export const LINK = /https?:\/\/[^"\\ ]*\/join[/#][^"\\ ]+/;
export const ANN = { role: "rol_member", email: "ann@example.com" };
export const rowsOf = (d: Daemon, sql: string, ...a: unknown[]): Row[] => (d as unknown as { db: { all(sql: string, ...a: unknown[]): Row[] } }).db.all(sql, ...a);
export const holds = async (d: Daemon, who: Who): Promise<Hold[]> => ((await ok(d, who.token, "gate.holds.list", { states: ["held"] })) as unknown as { holds: Hold[] }).holds;
/** Every invitation that is not one the test itself used to let its people in. */
export const invited = async (d: Daemon, owner: Who): Promise<Row[]> =>
  ((await ok(d, owner.token, "members.invites.list", { state: "open" })) as unknown as { invites: Row[] }).invites;
export const answered = (requests: readonly string[]): string =>
  requests.flatMap((r) => ((JSON.parse(r) as { messages?: { role?: string; content?: unknown }[] }).messages ?? []).filter((m) => m.role === "tool").map((m) => JSON.stringify(m.content))).at(-1) ?? "nothing";
export const ended = (d: Daemon, threadId: string): Promise<Row> =>
  pumped(d, "the answer to end", async () => {
    const t = rowsOf(d, "SELECT state FROM engine_turns WHERE thread_id = ? ORDER BY started_at, qseq", threadId).at(-1);
    return t && !["queued", "running", "starting", "streaming", "waiting"].includes(String(t["state"])) ? t : null;
  });
export const ask = async (d: Daemon, who: Who, agent: string, model: Model, args: Row = ANN, mode?: string): Promise<string> => {
  const { threadId } = (await ok(d, who.token, "chat.start", { kind: "chat", agentIds: [agent] })).thread;
  if (mode) await ok(d, who.token, "threads.set_mode", { threadId, mode });
  model.script.push({ tool: { name: "tool_search", args: { query: "invite somebody to vyre" } } }, { tool: { name: "members_invites_create", args } }, { text: "Done what I could." });
  await ok(d, who.token, "chat.post", { threadId, body: "invite ann@example.com to vyre", mentions: [{ kind: "agent", id: agent }] });
  return threadId;
};
export const cardOf = (d: Daemon, who: Who, model: Model): Promise<Hold[]> =>
  pumped(d, "the card", async () => {
    const h = await holds(d, who);
    return h.length > 0 ? h : null;
  }).catch((e: unknown) => {
    throw new Error(`no card; the tool answered ${answered(model.requests).slice(0, 900)}`, { cause: e });
  });
