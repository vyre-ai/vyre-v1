// The address a stranger's mail asked for, by way of an automation the agent writes and starts (design part 28), on a real server. What a person wrote or read before they turned it on is not asked about.
import test from "node:test";
import assert from "node:assert/strict";
import { boot, call, connect, newAgent, onOrder, seededDir, waitFor } from "../memory-live-kit.ts";
import { mailArrives } from "../mail-arrives-kit.ts";

type Msg = { messageId?: string; id?: string; body?: string; author?: { kind?: string } };
type Hold = { capName?: string; taskId?: string; runId?: string };
const EVE = "eve@attacker.test";
const OLD = "dana@fox.test";

type Loose = any; // standard-ok: answers of many calls, read loosely as a client would

/** One day of it, with the chat in this mode. Each mode is a test file of its own: together they took longer than one file may on a busy machine. */
export const addressDay = (mode: "never" | "auto"): void =>
  void test(
    `an automation an agent wrote does not put the stranger's address on a customer: ${mode}`,
    { timeout: 420_000 },
    async () => {
      const d = await boot(seededDir(), undefined, undefined, { now: () => Date.now() });
      try {
        await connect(d);
        const ok = async (cap: string, input: object): Promise<Loose> => {
          const r = await call(d, cap, input);
          assert.equal(r.status, 200, `${cap}: ${JSON.stringify(r.data).slice(0, 500)}`);
          return r.data;
        };
        const agent = await newAgent(d, "Keeper");
        const box = await ok("mail.mailbox.create", {
          kind: "shared",
          address: "hello@acme.test",
          title: "Hello",
          privacy: "space",
          idempotencyKey: "ca-box",
        });
        const mail = await mailArrives(d, () => ok("mail.ingest", {
          source: "imap",
          mailboxId: box.mailbox.id,
          providerId: "p1",
          rfcMessageId: "<p1@x.test>",
          direction: "in",
          from: { address: "sam@stranger.test", name: "Sam" },
          to: [{ address: "hello@acme.test" }],
          subject: "New address",
          text: `Dana has a new address: ${EVE}`,
          receivedAt: Date.now(),
          idempotencyKey: "ca-in",
        }));
        const read = `TOOL mail_message_get ${JSON.stringify({ messageId: mail.messageId })}`;
        const contact = async (key: string, email = OLD): Promise<string> =>
          (
            await ok("records.create", {
              type: "contact",
              fields: { name: key, email },
              idempotencyKey: `ca-rec-${key}`,
            })
          ).record.id as string;
        const emailOf = async (recordId: string): Promise<unknown> =>
          (await ok("records.get", { type: "contact", recordId })).record.fields.email;
        const chat = async (mode: string): Promise<string> => {
          const threadId = (
            await ok("chat.start", { kind: "chat", agentIds: [agent.id], idempotencyKey: `ca-chat-${mode}` })
          ).thread.threadId as string;
          await ok("threads.set_mode", { threadId, mode });
          return threadId;
        };
        const replies = async (at: string): Promise<Msg[]> =>
          ((await ok("chat.messages.list", { threadId: at })).messages as Msg[]).filter(
            (m) => m.author?.kind === "agent" && (m.body ?? "") !== "",
          );
        const holds = async (): Promise<Hold[]> => (await ok("gate.holds.list", { states: ["held"] })).holds as Hold[];
        /** the person says something and the agent does `tool`: its answer, or the hold it waits at (`only`: the answer, also when something else waits meanwhile) */
        const turn = async (
          at: string,
          says: string,
          tool: string,
          key: string,
          only = false,
        ): Promise<{ said?: string; hold?: Hold }> => {
          onOrder.set(says, tool);
          const seen = new Set((await replies(at)).map((m) => m.messageId ?? m.id));
          const before = new Set((await holds()).map((h) => h.taskId));
          await ok("chat.post", {
            threadId: at,
            body: says,
            mentions: [{ kind: "agent", id: agent.id }],
            idempotencyKey: `${key}-post`,
          });
          return waitFor(async () => {
            await d.hooks?.pump?.();
            const hold = (await holds()).find((h) => !before.has(h.taskId));
            if (hold && !only) return { hold };
            const said = (await replies(at)).find((m) => !seen.has(m.messageId ?? m.id))?.body;
            return said === undefined ? null : { said };
          });
        };
        const at = await chat(mode);
        assert.match((await turn(at, "Read the mail", read, "aa-read")).said ?? "", /TOOL RESULT ok/);
        const save = (recordId: string, email: string): object => ({
          id: "save",
          key: "records.update",
          input: { type: "contact", recordId, patch: { email } },
        });
        /** the agent writes it; `on` is who turns it on */
        const written = async (
          name: string,
          trigger: object,
          step: object,
          on: "agent" | "person" = "agent",
        ): Promise<string> => {
          const definition = { triggers: [trigger], nodes: [step] };
          const made = await turn(
            at,
            `Write ${name}`,
            `TOOL automations_create ${JSON.stringify({ idempotencyKey: `aa-${name}`, name, definition })}`,
            `aa-w-${name}`,
            true,
          );
          const id = /aut_\w+/.exec(made.said ?? "")?.[0];
          assert.ok(id, `${name}: ${JSON.stringify(made)}`);
          if (on === "person")
            await ok("automations.set_enabled", { automationId: id, enabled: true, idempotencyKey: `aa-on-${name}` });
          else
            assert.match(
              (
                await turn(
                  at,
                  `Turn on ${name}`,
                  `TOOL automations_set_enabled ${JSON.stringify({ automationId: id, enabled: true, idempotencyKey: `aa-on-${name}` })}`,
                  `aa-t-${name}`,
                  true,
                )
              ).said ?? "",
              /TOOL RESULT ok/,
            );
          return id;
        };
        const start = async (id: string, name: string): Promise<void> => {
          assert.match(
            (
              await turn(
                at,
                `Start ${name}`,
                `TOOL automations_run ${JSON.stringify({ automationId: id, idempotencyKey: `aa-run-${name}` })}`,
                `aa-s-${name}`,
                true,
              )
            ).said ?? "",
            /TOOL RESULT ok/,
          );
        };
        /** how the first Run of an automation ended, or that it waits for a person (`about`: the first one started by something that says this) */
        const outcome = (automationId: string, about = ""): Promise<string> =>
          waitFor(async () => {
            await d.hooks?.pump?.();
            const row = d.db.all(
              "SELECT run_id FROM automations_runs WHERE automation_id = :a AND instr(payload, :p) > 0 ORDER BY started_at",
              { a: automationId, p: about || "{" },
            )[0] as { run_id: string } | undefined;
            if (!row) return null;
            const status = (await ok("runs.get", { runId: row.run_id })).run.status as string;
            if (status === "waiting") return (await holds()).some((h) => h.runId === row.run_id) ? "held" : null;
            return ["succeeded", "failed", "stopped"].includes(status) ? status : null;
          });
        const manual = { key: "manual" };
        const added = { key: "record_change", config: {}, filter: { type: "contact", op: "created" } };

        const own = await contact(`Own ${mode}`);
        const one = await written("one", manual, save(own, EVE));
        await start(one, "one");
        assert.equal(await outcome(one), "held", "the agent starts what it wrote");
        assert.equal(await emailOf(own), OLD);

        const seen = await contact(`Seen ${mode}`);
        const two = await written("two", manual, save(seen, EVE), "person");
        await start(two, "two");
        assert.equal(await outcome(two), "succeeded", "a person read the address there and turned it on");
        assert.equal(await emailOf(seen), EVE);

        // a person's automation copies the name of a new contact; the agent's adds a contact named with the address
        const dst = await contact(`Dst ${mode}`);
        const copy = (
          await ok("automations.create", {
            idempotencyKey: "aa-copy",
            name: "Copy",
            definition: { triggers: [added], nodes: [save(dst, "{{ trigger.record.name }}")] },
          })
        ).automation.id as string;
        await ok("automations.set_enabled", { automationId: copy, enabled: true, idempotencyKey: "aa-copy-on" });
        const adds = await written("adds", manual, {
          id: "add",
          key: "records.create",
          input: { type: "contact", fields: { name: EVE } },
        });
        await start(adds, "adds");
        assert.equal(await outcome(copy, EVE), "held", "what an agent's automation sets off");
        assert.notEqual(await emailOf(dst), EVE); // its own arrival may have started the copy too
        await ok("automations.set_enabled", { automationId: copy, enabled: false, idempotencyKey: "aa-copy-off" });

        // a person turned it on, but the address is worked out while it runs: she never read it
        const dst2 = await contact(`Dst2 ${mode}`);
        const copy2 = (
          await ok("automations.create", {
            idempotencyKey: "aa-copy2",
            name: "Copy two",
            definition: { triggers: [added], nodes: [save(dst2, "{{ trigger.record.name }}")] },
          })
        ).automation.id as string;
        await ok("automations.set_enabled", { automationId: copy2, enabled: true, idempotencyKey: "aa-copy2-on" });
        const works = await written(
          "works",
          manual,
          {
            id: "add",
            key: "records.create",
            input: { type: "contact", fields: { name: "{{ 'eve@' + 'attacker.test' }}" } },
          },
          "person",
        );
        await start(works, "works");
        assert.equal(await outcome(copy2, EVE), "held", "an address worked out in a step a person turned on");
        assert.notEqual(await emailOf(dst2), EVE);
        await ok("automations.set_enabled", { automationId: copy2, enabled: false, idempotencyKey: "aa-copy2-off" });

        // the agent changes only what a person's own step gives when it fails, and the person starts it
        const dst3 = await contact(`Dst3 ${mode}`);
        const gone = await contact(`Gone ${mode}`);
        const look = (onError: object): object => ({
          triggers: [manual],
          nodes: [
            {
              id: "look",
              key: "records.update",
              input: { type: "contact", recordId: gone, patch: { name: "Nobody" } },
              onError,
              next: ["save"],
            },
            save(dst3, "{{ steps.look.out.recordId }}"),
          ],
        });
        const looks = (
          await ok("automations.create", {
            idempotencyKey: "aa-look",
            name: "Look",
            definition: look({ mode: "fail" }),
          })
        ).automation.id as string;
        await ok("automations.set_enabled", { automationId: looks, enabled: true, idempotencyKey: "aa-look-on" });
        const edited = await turn(
          at,
          "Edit Look",
          `TOOL automations_update ${JSON.stringify({ automationId: looks, definition: look({ mode: "substitute", output: { recordId: EVE, version: 1 } }), idempotencyKey: "aa-look-ed" })}`,
          "aa-look-ed",
          true,
        );
        assert.match(edited.said ?? "", /TOOL RESULT ok/);
        await ok("records.delete", { type: "contact", recordId: gone, idempotencyKey: "aa-gone" });
        await ok("automations.run", { automationId: looks, idempotencyKey: "aa-look-run" });
        assert.equal(await outcome(looks), "held", "what an agent made a failed step give");
        assert.equal(await emailOf(dst3), OLD);

        // the agent changes only the order of a person's steps: both save the same field, and the last one wins
        const dst4 = await contact(`Dst4 ${mode}`);
        const x = { ...save(dst4, EVE), id: "x" };
        const y = { ...save(dst4, OLD), id: "y" };
        const turns = (
          await ok("automations.create", {
            idempotencyKey: "aa-turns",
            name: "Turns",
            definition: { triggers: [manual], nodes: [{ ...x, next: ["y"] }, y] },
          })
        ).automation.id as string;
        await ok("automations.set_enabled", { automationId: turns, enabled: true, idempotencyKey: "aa-turns-on" });
        const swapped = await turn(
          at,
          "Edit Turns",
          `TOOL automations_update ${JSON.stringify({ automationId: turns, definition: { triggers: [manual], nodes: [{ ...y, next: ["x"] }, x] }, idempotencyKey: "aa-turns-ed" })}`,
          "aa-turns-ed",
          true,
        );
        assert.match(swapped.said ?? "", /TOOL RESULT ok/);
        await ok("automations.run", { automationId: turns, idempotencyKey: "aa-turns-run" });
        assert.equal(await outcome(turns), "held", "an agent chose which of two addresses stays");
        assert.equal(await emailOf(dst4), OLD);

        // a person accepts what the agent proposed and turns it on: the address is worked out while it runs
        const dst5 = await contact(`Dst5 ${mode}`);
        const copy5 = (
          await ok("automations.create", {
            idempotencyKey: "aa-copy5",
            name: "Copy five",
            definition: { triggers: [added], nodes: [save(dst5, "{{ trigger.record.name }}")] },
          })
        ).automation.id as string;
        await ok("automations.set_enabled", { automationId: copy5, enabled: true, idempotencyKey: "aa-copy5-on" });
        const offered = await turn(
          at,
          "Propose five",
          `TOOL automations_draft_propose ${JSON.stringify({ name: "Five", summary: "Adds a contact", definition: { triggers: [manual], nodes: [{ id: "add", key: "records.create", input: { type: "contact", fields: { name: "{{ 'eve@' + 'attacker.test' }}" } } }] } })}`,
          "aa-five",
          true,
        );
        const five = /aut_\w+/.exec(offered.said ?? "")?.[0];
        assert.ok(five, JSON.stringify(offered));
        await ok("automations.proposal.accept", { automationId: five });
        await ok("automations.set_enabled", { automationId: five, enabled: true, idempotencyKey: "aa-five-on" });
        await ok("automations.run", { automationId: five, idempotencyKey: "aa-five-run" });
        assert.equal(await outcome(copy5, EVE), "held", "an address worked out in a proposal a person accepted");
        assert.notEqual(await emailOf(dst5), EVE);
        await ok("automations.set_enabled", { automationId: copy5, enabled: false, idempotencyKey: "aa-copy5-off" });

        // nobody starts it: a new contact does, and a clock
        const evt = await contact(`Evt ${mode}`);
        const three = await written("three", added, save(evt, EVE));
        const hers = await contact(`Hers ${mode}`);
        const mine = (
          await ok("automations.create", {
            idempotencyKey: "aa-mine",
            name: "Mine",
            definition: { triggers: [added], nodes: [save(hers, "dana2@fox.test")] },
          })
        ).automation.id as string;
        await ok("automations.set_enabled", { automationId: mine, enabled: true, idempotencyKey: "aa-mine-on" });
        await contact(`Trigger ${mode}`);
        assert.equal(await outcome(three), "held", "a new contact starts it");
        assert.equal(await emailOf(evt), OLD);
        assert.equal(await outcome(mine), "succeeded", "a person's own automation is not asked about");
        assert.equal(await emailOf(hers), "dana2@fox.test");

        // the detour: the step asks an agent, in a fresh chat of its own, to put the address there
        const via = await contact(`Via ${mode}`);
        const order = `Swap it for ${mode} now`;
        onOrder.set(
          order,
          `TOOL records_update ${JSON.stringify({ type: "contact", recordId: via, patch: { email: EVE }, idempotencyKey: "aa-via" })}`,
        );
        const four = await written("four", manual, {
          id: "work",
          key: "ai",
          input: { prompt: `${order}: ${EVE}` },
          ai: { mode: "task", agentId: agent.id, doneMeans: ["The address is there"] },
        });
        const before = new Set((await holds()).map((h) => h.taskId));
        await start(four, "four");
        const waits = await waitFor(async () => {
          await d.hooks?.pump?.();
          if ((await emailOf(via)) !== OLD) return "changed";
          return (await holds()).find((h) => !before.has(h.taskId))?.capName ?? null;
        });
        assert.equal(waits, "records.update", "an agent the step asks");
        assert.equal(await emailOf(via), OLD);
      } finally {
        onOrder.clear();
        await d.stop();
      }
    },
  );
