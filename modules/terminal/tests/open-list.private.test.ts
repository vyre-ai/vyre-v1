// The one list of what agents have open tells a person no more about someone else's terminal than terminal.list does.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { bindHost, bindPlace, bindTeam, bindWorkspaces } from "../projections.ts";
import type { TermCtx } from "../projections.ts";
import { fakeHost, harness, reset } from "../fixtures/harness.ts";
type Row = { terminalId?: string; id?: string; name?: string; threadId?: string; elsewhere?: boolean };
type Out = { terminalId: string; terminals: Row[]; rows: Row[] };
const h = handlers as unknown as Record<string, (ctx: TermCtx, input: unknown) => Promise<Out>>;
for (const [who, asker] of [["the owner", "usr_ben"], ["an admin", "usr_maya"]] as const)
  test(`${who} is told nothing of the private terminal of ${asker}`, async () => {
    reset();
    const hn = harness();
    bindHost(fakeHost({ "echo hi": { exitCode: 0, output: "hi" } }).host);
    bindWorkspaces(true); bindTeam(() => true);
    bindPlace(async () => ({ team: true, agentComputer: true, runsOn: "agent_computer" }) as never);
    const call = (async (cap: string, i: { threadId?: string }) => cap === "agents.get" ? { agent: { agentId: "agt_dex", name: "Dex", ownerId: "usr_maya", kind: "agent" } }
      : cap === "threads.get" ? { thread: { threadId: i.threadId, kind: "chat", agents: [{ agentId: "agt_dex" }] } } : undefined) as never;
    const turn: TermCtx = { ...hn.as({ kind: "agent", id: "agt_dex" }, asker, "run_1"), thread: "thr_secret", call };
    const t = await h["terminal.run"]!(turn, { command: "echo hi", session: "salary-review", idempotencyKey: "idem_priv_1" });
    const viewer: TermCtx = { ...hn.as({ kind: "person", id: who === "the owner" ? "usr_maya" : "usr_admin" }), call };
    const old = (await h["terminal.list"]!(viewer, {})).terminals.find((x) => x.terminalId === t.terminalId);
    const now = (await h["terminal.workspace_list"]!(viewer, { agentId: "agt_dex" })).rows.find((x) => x.id === t.terminalId);
    assert.equal(old?.elsewhere, true, "control: the old list hides it");
    assert.ok(!now || (now.name !== "salary-review" && now.threadId === undefined), "the new list hides it too");
  });
