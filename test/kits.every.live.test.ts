// Every Kit in kits/, installed on a booted daemon the way an owner does it, then used once: a new record of each type it brings, each of its agents answers in a chat and uses one of its
// tools, and each guide it puts in Files is read: plain steps, no commands. The list of Kits is the folder, so a Kit added later is tested by itself.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { CODE_ROOT } from "../host/src/daemon/daemon.ts";
import { claimedSpace, hostLog, scriptedModel, stop, waitFor } from "./support/eco-live.ts";

interface Field { key: string; type: string; required?: boolean; options?: { choices?: { key: string }[] } }
interface Item {
  key: string;
  title: string;
  apply?: { cap: string; input: Record<string, unknown> };
  agent?: { name: string };
}
interface Kit { key: string; items: Item[] }

const folders = fs
  .readdirSync(path.join(CODE_ROOT, "kits"), { withFileTypes: true })
  .filter((e) => e.isDirectory())
  .map((e) => e.name)
  .sort();
const kits: Kit[] = folders.map((k) => JSON.parse(fs.readFileSync(path.join(CODE_ROOT, "kits", k, "kit.json"), "utf8")) as Kit);

const typesOf = (k: Kit): { type: string; fields: Field[] }[] =>
  k.items.flatMap((i) =>
    i.apply?.cap === "schema.apply"
      ? (i.apply.input["ops"] as { op: string; type: string; def: { fields: Field[] } }[])
          .filter((o) => o.op === "type.create")
          .map((o) => ({ type: o.type, fields: o.def.fields }))
      : [],
  );
const agentsOf = (k: Kit): { name: string; allowed: string[] }[] =>
  k.items.flatMap((i) =>
    i.apply?.cap === "agents.create"
      ? [{ name: String(i.apply.input["name"]), allowed: (i.apply.input["tools"] as { allowed?: string[] } | undefined)?.allowed ?? [] }]
      : i.agent ? [{ name: i.agent.name, allowed: [] }] : [],
  );
const guidesOf = (k: Kit): string[] =>
  k.items.flatMap((i) => (i.apply?.cap === "file.put" ? [String(i.apply.input["path"])] : []));

/** What a person types in a new record: the fields that must be filled, and every choice field with its first choice. */
const newRecord = (fields: Field[]): Record<string, unknown> =>
  Object.fromEntries(
    fields.flatMap((f): [string, unknown][] => {
      if (f.type === "choice") return [[f.key, f.options?.choices?.[0]?.key]];
      return f.required || f.key === "title" || f.key === "name" ? [[f.key, "Dana Reyes"]] : [];
    }),
  );

test("every Kit in the folder installs on a real server and can be used once", async () => {
  let toolResult = "";
  let wanted: string | null = null;
  const asked: string[] = [];
  const model = scriptedModel(async function* (input, run) {
    asked.push(JSON.stringify(input));
    if (wanted !== null) toolResult = JSON.stringify(yield* run("records_query", { type: wanted }));
    yield { type: "text", text: "Here is what I found." };
    yield { type: "done" };
  });
  const { d, api } = await claimedSpace(model);
  try {
    const listed = (await api("kits.list", {})).kits as { key: string; kitId: string }[];
    assert.deepEqual(listed.map((k) => k.key).sort(), folders, "every Kit in the folder is offered");

    for (const kit of kits) {
      const kitId = listed.find((k) => k.key === kit.key)!.kitId;
      const sheet = (await api("kits.install_sheet", { kitId })).sheet;
      assert.deepEqual(sheet.problems, [], `${kit.key}: the sheet shows a problem before Install`);
      assert.equal((await api("kits.install", { kitId, accepted: true })).kit.installed, true, kit.key);

      for (const t of typesOf(kit)) {
        const made = await api("records.create", { type: t.type, fields: newRecord(t.fields), idempotencyKey: `use-${t.type}` });
        assert.ok(made, `${kit.key}: a new ${t.type}`);
      }

      const have = (await api("agents.list", {})).agents as { name: string; agentId: string }[];
      for (const a of agentsOf(kit)) {
        const agentId = have.find((x) => x.name === a.name)?.agentId;
        assert.ok(agentId, `${kit.key}: the agent ${a.name} exists`);
        wanted = a.allowed.includes("records_query") ? (typesOf(kit)[0]?.type ?? null) : null;
        toolResult = "";
        const chat = (await api("chat.start", { kind: "chat", agentIds: [agentId], idempotencyKey: `use-${agentId}` })).thread.threadId as string;
        await api("chat.post", { threadId: chat, body: "What is new?", mentions: [{ kind: "agent", id: agentId }], idempotencyKey: `ask-${agentId}` });
        await waitFor(
          async () => {
            await d.hooks?.pump?.();
            const ms = (await api("chat.messages.list", { threadId: chat })).messages as { author?: { kind?: string }; body?: string }[];
            return ms.some((m) => m.author?.kind === "agent" && m.body === "Here is what I found.") ? true : null;
          },
          60_000,
          () => hostLog(d),
        );
        if (wanted !== null) assert.ok(toolResult.includes("Dana Reyes"), `${kit.key}: ${a.name} reads the new ${wanted}: ${toolResult.slice(0, 400)}`);
      }

      for (const guide of guidesOf(kit)) {
        const { fileId } = await api("files.resolve", { path: guide });
        const read = JSON.stringify(await api("files.read", { fileId, as: "text" }));
        assert.match(read, /1\. Open \*\*/, `${kit.key}: ${guide} can be read and has numbered steps`);
        assert.doesNotMatch(read, /```|\bvyre [a-z]+/, `${kit.key}: ${guide} asks nobody to type a command`);
      }
    }

    // a Kit's Automation waits for its own form: neither a form of the company's own nor the law firm's starts the estate one
    const autos = (await api("automations.list", {})).automations as { id: string; name: string }[];
    const idOf = (name: string): string => autos.find((a) => a.name === name)!.id;
    const estate = idOf("Questionnaire received");
    assert.equal(autos.some((a) => a.name === "New intake"), false, "the Journey is the one call-back");
    await api("automations.set_enabled", { automationId: estate, enabled: true });
    const runsOf = async (id: string): Promise<number> =>
      ((await api("runs.list", { scope: "subject", subject: { type: "automation", id } })).runs as unknown[] | undefined)?.length ?? 0;
    const fillIn = async (form: { formId: string; slug: string }, key: string): Promise<void> => {
      await api("forms.fields_set", { formId: form.formId, fields: [{ field: "name", mode: "ask" }] });
      await api("forms.publish", { formId: form.formId });
      const sent = await fetch(`${d.url}/f/submit`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ slug: form.slug, answers: { name: "A Visitor" }, idempotencyKey: key, attribution: { consent: true } }),
      });
      assert.equal(sent.status, 200, await sent.text());
      for (let i = 0; i < 3; i++) await d.hooks?.pump?.();
    };
    await api("schema.apply", { ops: [{ op: "type.create", type: "visitor", def: { title: "Visitor", plural: "Visitors", fields: [{ key: "name", type: "text", title: "Name" }] } }], idempotencyKey: "use-visitor" });
    await fillIn((await api("forms.create", { name: "Guest book", recordType: "visitor", kind: "public", idempotencyKey: "use-guest-form" })).form, "use-guest-book");
    assert.equal(await runsOf(estate), 0, "another form does not start it");
    const contact = ((await api("forms.list", {})).forms as { formId: string; slug: string; name: string }[]).find((f) => f.name === "Contact us")!;
    await fillIn(contact, "use-contact-us");
    assert.equal(await runsOf(estate), 0, "the estate Automation is not started by the law firm's form");
    // the estate questionnaire: the client's answers reach the summary, the Tax ID does not
    const questionnaire = ((await api("forms.list", {})).forms as { formId: string; slug: string; name: string }[]).find((f) => f.name === "Estate planning questionnaire")!;
    await api("forms.fields_set", { formId: questionnaire.formId, fields: ["family", "assets", "wishes"].map((field) => ({ field, mode: "ask" })) });
    await api("forms.publish", { formId: questionnaire.formId });
    const plan = (await api("records.create", { type: "client_plan", fields: { client: "Harold Whitfield", tax_id: "987-65-4321" }, idempotencyKey: "use-plan" })).record.id as string;
    const link = (await api("forms.link_create", { formId: questionnaire.formId, recordId: plan, singleUse: true, idempotencyKey: "use-link" })).url as string;
    const answered = await fetch(`${d.url}/f/submit`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        slug: questionnaire.slug,
        token: new URL(link, d.url).searchParams.get("t"),
        answers: { family: "Married, two sons", assets: "A house on Elm Street", wishes: "Everything to a family trust" },
        idempotencyKey: "use-questionnaire",
        attribution: { consent: true },
      }),
    });
    assert.equal(answered.status, 200, await answered.text());
    const summaryAsk = await waitFor(
      async () => ((await d.hooks?.pump?.()), asked.find((a) => a.includes("one-page summary")) ?? null),
      60_000,
      () => hostLog(d),
    );
    for (const answer of ["Married, two sons", "A house on Elm Street", "Everything to a family trust"])
      assert.ok(summaryAsk.includes(answer), `the summary is asked with "${answer}"`);
    assert.equal(await runsOf(estate), 1, "its own form starts it");
    assert.ok(!asked.some((a) => a.includes("987-65-4321")), "the Tax ID never reaches the model");
  } finally {
    await stop(d);
  }
});
