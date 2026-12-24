// Keys at the network edge for an agent's terminal (sessions.ts run, edge.ts): where the workspace's network can be listened on, a command that names a key whose item allows hosts is given a placeholder and a
// proxy, and the machine is handed the value only as an edge key, never in the command's environment. It still needs a rule or a yes, like a key with no hosts or a workspace that cannot be listened on.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { bindHost, bindValues, ensure } from "../projections.ts";
import { codeOf, fakeHost, harness, reset } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: any) => Promise<any> | any>; // standard-ok: the handler table the other terminal tests use
const KEY = `tok_edge_${Math.random().toString(36).slice(2)}0123456789`;
const AGENT = { kind: "agent" as const, id: "agt_intake" };
let n = 0;

function setup(o: { hosts?: string[]; canEdge: boolean; rule?: boolean }) {
  reset();
  const hn = harness();
  const host = fakeHost({});
  const withEdge = { ...host.host, canEdge: async () => o.canEdge };
  bindHost(withEdge as typeof host.host);
  bindValues({
    async lookup(handle) {
      return handle === "#Dana_Api.key"
        ? {
            kind: "value" as const,
            itemId: "vit_api",
            value: KEY,
            spaceOnly: false,
            injectIntoDeployments: false,
            ...(o.hosts ? { allowedHosts: o.hosts } : {}),
          }
        : { kind: "unknown" as const };
    },
  });
  ensure(hn.ctx.db);
  if (o.rule !== false)
    hn.ctx.db.run(
      "INSERT OR REPLACE INTO terminal_rules (person_id, allow, ask, deny, folders, updated_at) VALUES (?, ?, '[]', '[]', '[]', 0)",
      "usr_dana",
      JSON.stringify(["curl"]),
    );
  return { hn, host };
}
const run = (hn: Harness, command: string) =>
  h["terminal.run"]!(hn.as(AGENT, "usr_dana"), { command, idempotencyKey: `idem_e_${++n}` });
const LINE = "curl -H 'Authorization: Bearer #Dana_Api.key' https://api.example.com";

test("with a workspace the edge can reach and hosts on the item, the machine is given an edge key, not an environment value", async () => {
  const { hn, host } = setup({ hosts: ["api.example.com"], canEdge: true });
  await run(hn, LINE);
  const sent = host.calls.find((c) => c.op === "run")?.args as {
    env: Record<string, string>;
    edge?: Array<Record<string, unknown>>;
  };
  assert.deepEqual(sent.env, {}, "the command's environment holds nothing");
  assert.equal(sent.edge?.length, 1);
  assert.equal(sent.edge?.[0]?.["hosts"] instanceof Array, true);
  assert.deepEqual((sent.edge?.[0]?.["hosts"] as string[]) ?? [], ["api.example.com"]);
  assert.equal(sent.edge?.[0]?.["itemId"], "vit_api");
});

test("a key held at the edge still needs a person's rule for the command, until the ledger and the gate land", async () => {
  const a = setup({ hosts: ["api.example.com"], canEdge: true, rule: false });
  await assert.rejects(() => run(a.hn, LINE), /runs only when you have allowed that command/);
  assert.equal(a.host.calls.filter((c) => c.op === "run").length, 0);
});

test("an item that names no hosts keeps the rule: refused without one, run with its value as the environment when a rule allows it", async () => {
  const a = setup({ canEdge: true, rule: false });
  await assert.rejects(() => run(a.hn, LINE), /runs only when you have allowed that command/);
  assert.equal(a.host.calls.filter((c) => c.op === "run").length, 0);
  const b = setup({ canEdge: true });
  b.hn.ctx.db.run(
    "INSERT OR REPLACE INTO terminal_rules (person_id, allow, ask, deny, folders, updated_at) VALUES (?, ?, '[]', '[]', '[]', 0)",
    "usr_dana",
    JSON.stringify(["curl"]),
  );
  await run(b.hn, LINE);
  const sent = b.host.calls.find((c) => c.op === "run")?.args as { env: Record<string, string>; edge?: unknown };
  assert.equal(Object.values(sent.env).includes(KEY), true, "the allowed command holds the value, as before");
  assert.equal(sent.edge, undefined);
});

test("a workspace the edge cannot reach keeps the rule even for an item with hosts", async () => {
  const { hn, host } = setup({ hosts: ["api.example.com"], canEdge: false, rule: false });
  await assert.rejects(
    () => run(hn, LINE),
    (e: unknown) => codeOf(e) === "permission.role_lacks_permission",
  );
  assert.equal(host.calls.filter((c) => c.op === "run").length, 0);
});

test("a handle passed as an environment variable of the call is a value, not a placeholder: it needs a rule", async () => {
  const { hn, host } = setup({ hosts: ["api.example.com"], canEdge: true });
  await assert.rejects(
    () =>
      h["terminal.run"]!(hn.as(AGENT, "usr_dana"), {
        command: "env",
        env: { K: "#Dana_Api.key" },
        idempotencyKey: "idem_e_env",
      }),
    /runs only when you have allowed that command/,
  );
  assert.equal(host.calls.filter((c) => c.op === "run").length, 0);
});

test("the question says whether the agent gets the key: not where the edge holds it, yes where it cannot", async () => {
  for (const canEdge of [true, false]) {
    const a = setup({ hosts: ["api.example.com"], canEdge, rule: false });
    const asked: Record<string, unknown>[] = [];
    const ctx = a.hn.as(AGENT, "usr_dana");
    ctx.call = async (cap, input) => {
      if (cap === "agents.get") return { agent: { ownerId: "usr_dana" } };
      if (cap === "terminal.key.allow") asked.push(input as Record<string, unknown>);
      return {};
    };
    await assert.rejects(async () => h["terminal.run"]!(ctx, { command: LINE, idempotencyKey: `idem_direct_${canEdge}` }));
    assert.deepEqual(asked.map((x) => x["direct"] === true), [!canEdge]);
  }
});
