// On a booted Space with a scripted agent (guard's attack): the owner asks an agent for a goal, the agent drafts it and starts it itself. The goal then counts what that agent may read, not all its owner may read.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, call, clock, connect, hostLog, newAgent, seededDir, waitFor } from "./memory-live-kit.ts";

type Any = any; // eslint-disable-line @typescript-eslint/no-explicit-any
let k = 0;
const ok = async (d: Any, cap: string, input: Any): Promise<Any> => {
  const r = await call(d, cap, { idempotencyKey: `gas-${++k}`, ...input });
  assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data)}`);
  return r.data;
};

test(
  "an agent that starts a goal for its owner counts only what the agent itself may read",
  { timeout: 180_000 },
  async () => {
    const goals: Record<string, string> = {};
    const answers: Any[] = [];
    let agentId = "";
    let ended = false;
    const open: Any = async () => {
      const waiting = new Map<string, (r: Any) => void>();
      let n = 0;
      return {
        warm: true,
        async *send(input: Any): AsyncGenerator<Any> {
          const use = async function* (tool: string, args: Any): AsyncGenerator<Any, Any> {
            let r: Any;
            for (const [name, inp] of [
              ["tool_search", { query: tool }],
              [tool, args],
            ] as const) {
              const id = `c${++n}`;
              const p = new Promise<Any>((res) => waiting.set(id, res));
              yield { type: "tool_call", id, name, input: inp };
              r = await p;
            }
            answers.push({ tool, ok: r.ok, content: r.content });
            return r;
          };
          if (String(input.trigger?.body ?? "").includes("LOOK")) {
            for (const type of ["secret_deal", "open_deal", "late_deal"]) {
              const made: Any = yield* use("goals_create", {
                title: `Count ${type}`,
                deadline: clock.t + 4 * 86_400_000,
                leadAgentId: agentId,
                finish: { kind: "number", line: "Many", target: 1000, source: { kind: "records", type } },
              });
              const id = /gol_[a-z0-9]+/.exec(JSON.stringify(made.content))?.[0];
              if (!id) continue;
              goals[type] = id;
              yield* use("goals_confirm", { goalId: id });
            }
            ended = true;
          }
          yield { type: "text", text: "Done." };
          yield { type: "done" };
        },
        sendToolResult(id: string, r: Any) {
          waiting.get(id)?.(r);
        },
        inject() {},
        async cancel() {},
        async close() {},
      };
    };
    const d = await boot(seededDir(), open);
    const pump = setInterval(() => void d.hooks?.pump?.(), 100);
    try {
      await connect(d);
      for (const type of ["secret_deal", "open_deal", "late_deal"]) {
        const def = {
          title: type,
          plural: `${type}s`,
          icon: "table",
          titleField: "name",
          fields: [{ key: "name", type: "text", title: "Name" }],
        };
        await ok(d, "schema.apply", { ops: [{ op: "type.create", type, def }] });
        for (const name of ["Falcon", "Heron"]) await ok(d, "records.create", { type, fields: { name } });
      }
      await ok(d, "access.audience_set", { resource: { type: "record_type", id: "secret_deal" }, audience: "added" });
      agentId = (await newAgent(d, "Dex")).id;
      const threadId = (await ok(d, "chat.start", { kind: "chat", agentIds: [agentId] })).thread.threadId;
      await ok(d, "chat.post", { threadId, body: "LOOK please", mentions: [{ kind: "agent", id: agentId }] });
      await waitFor(
        async () => (ended ? true : null),
        60_000,
        () => hostLog(d) + JSON.stringify(answers),
      );
      const read = async (type: string): Promise<Any> => {
        const { goal } = await ok(d, "goals.get", { goalId: goals[type] });
        assert.notEqual(goal.status, "draft", `the agent started it: ${JSON.stringify(answers)}`);
        return goal;
      };
      assert.equal((await read("open_deal")).progress.value, 2, "a list the agent may read counts");
      const asked = (await ok(d, "gate.holds.list", { states: ["held"] })).holds as Any[];
      assert.deepEqual(asked.map((x) => x.capability ?? x.cap), [], "a goal that starts asks nobody for a yes that gives nothing");
      const said = (await ok(d, "chat.messages.list", { threadId })).messages as Any[];
      const drafted = said.map((m) => String(m.body)).filter((b) => b.startsWith("Goal drafted"));
      assert.equal(drafted.length, 3, "a goal that counted a list does not hold up the next one");
      assert.ok(drafted.every((b) => !b.includes("Press Start")), `the line stays true after the start: ${drafted[0]}`);
      const secret = await read("secret_deal");
      assert.equal(secret.progress.value, undefined, "a list closed to the agent is not read through its owner");
      assert.match(secret.progress.error, /save its finish line/);
      // the owner agrees in person: from then on it is read with the owner's own access
      await ok(d, "goals.update", { goalId: secret.id, finish: secret.finish });
      assert.equal((await ok(d, "goals.progress", { goalId: secret.id })).progress.value, 2);
    } finally {
      clearInterval(pump);
      await d.stop();
    }
  },
);
