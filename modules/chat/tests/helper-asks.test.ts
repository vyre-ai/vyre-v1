// A helper's question in a chat with several people: only the person the job was given for reads which job asks. New questions, and those saved before.
import test from "node:test";
import assert from "node:assert/strict";
import { handlers } from "../impl.ts";
import { g24dHandlers } from "../handlers/g24d.ts";
import { DANA, INTAKE, MAYA, harness } from "../fixtures/harness.ts";
import type { Harness, Loose } from "../fixtures/harness.ts";
import { questionBody } from "../../../lib/helper-result.ts";

type Fn = (ctx: Harness["ctx"], input: unknown) => Promise<Loose>;
const base = handlers as unknown as Record<string, Fn>;
const g = g24dHandlers as unknown as Record<string, Fn>;
let n = 0;

async function ask(needsPerson: boolean): Promise<{ hn: Harness; t: string; tasks: Loose[] }> {
  const tasks: Loose[] = [];
  const hn = harness({ calls: { "tasks.create": (i: unknown) => (tasks.push(i as Loose), { task: { id: `tsk_${tasks.length}` } }) } });
  const made = await base["channels.create"]!(hn.ctx, { name: "jobs", visibility: "invite", memberIds: [MAYA], agentIds: [INTAKE], idempotencyKey: `ha-${++n}` });
  const t = made.channel.mainThreadId as string;
  const h = await g["chat.helper.start"]!(hn.agent(), { threadId: t, title: "Fire Bob in March", instruction: "Look.", agentId: INTAKE });
  await g["chat.helper.note"]!(hn.agent(), { threadId: h.helper.threadId, kind: "question", body: "Which year?", ...(needsPerson ? { needsPerson } : {}) });
  return { hn, t, tasks };
}
const read = async (hn: Harness, who: string, t: string): Promise<Loose[]> => (await base["chat.messages.list"]!(hn.person(who), { threadId: t, limit: 100 })).messages;
const last = async (hn: Harness, who: string, t: string): Promise<Loose> => (await read(hn, who, t)).at(-1)!;
const restart = (hn: Harness) => harness({ raw: { all: (s, ...a) => hn.raw.all(s, ...a), run: (s, ...a) => hn.raw.run(s, ...a) } });

async function hidden(hn: Harness, t: string) {
  const maya = await read(hn, MAYA, t);
  assert.doesNotMatch(JSON.stringify(maya), /Fire Bob|Which year/);
  assert.equal(maya.at(-1)!.body, "A helper asked a question.");
  const dana = await last(hn, DANA, t);
  assert.match(dana.body, /^Helper "Fire Bob in March" asks\.[^]*Which year\?/);
  assert.equal(dana.blocks[0].data.title, "Fire Bob in March");
}
async function hiddenCard(hn: Harness, t: string) {
  const maya = await read(hn, MAYA, t);
  assert.doesNotMatch(JSON.stringify(maya), /Fire Bob/);
  assert.equal(maya.at(-1)!.blocks[0].data.prompt, "A helper asks: Which year?");
  assert.equal((await last(hn, DANA, t)).blocks[0].data.prompt, "Fire Bob in March asks: Which year?");
  assert.doesNotMatch(JSON.stringify(hn.raw.all("SELECT data FROM chat_block")), /Fire Bob/, "the open card, which others may answer");
}

test("a question to the agent: a colleague reads only that a helper asked, the person the job is for reads it whole", async () => {
  const { hn, t } = await ask(false);
  await hidden(hn, t);
});

test("a question a person answers: a colleague reads the question and not the job, the task names no job either", async () => {
  const { hn, t, tasks } = await ask(true);
  await hiddenCard(hn, t);
  const card = tasks.filter((x) => x["kind"] === "answer");
  assert.equal(card.length, 1);
  assert.doesNotMatch(JSON.stringify(card), /Fire Bob/);
});

test("questions saved before are rewritten once, and a second start changes nothing", async () => {
  for (const person of [false, true]) {
    const { hn, t } = await ask(person);
    const row = hn.raw.all("SELECT id, blocks FROM chat_message WHERE thread = ? ORDER BY threadSeq DESC LIMIT 1", t)[0] as Loose;
    const blocks = JSON.parse(row.blocks);
    delete blocks[0].data.words;
    delete blocks[0].data.title;
    if (person) {
      blocks[0].data.prompt = "Fire Bob in March asks: Which year?";
      hn.raw.run("UPDATE chat_block SET data = ? WHERE id = ?", JSON.stringify(blocks[0].data), blocks[0].id);
    }
    hn.raw.run("UPDATE chat_message SET body = ?, blocks = ?, askedBy = NULL WHERE id = ?", person ? "" : questionBody("Fire Bob in March", "Which year?"), JSON.stringify(blocks), row.id);
    const again = restart(hn);
    await (person ? hiddenCard : hidden)(again, t);
    const rows = () => JSON.stringify(hn.raw.all("SELECT * FROM chat_message ORDER BY thread, threadSeq"));
    const once = rows();
    await read(restart(hn), MAYA, t);
    assert.equal(rows(), once);
  }
});
