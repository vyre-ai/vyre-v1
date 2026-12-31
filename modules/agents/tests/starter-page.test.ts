// agents: a page Vyre wrote and nobody edited is known in every version of its words and gets today's; any other page is left alone.
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { handlers } from "../impl.ts";
import { upgradeStarterAgentMd } from "../handlers/crud.ts";
import { AGENT_MD_DEFAULT, ASSISTANT_AGENT_MD } from "../projections.ts";
import { EARLIER, followed, pagePrint, renewed } from "../starter-page.ts";
import { harness } from "../fixtures/harness.ts";
import type { Harness } from "../fixtures/harness.ts";

const h = handlers as unknown as Record<string, (ctx: Harness["ctx"], input: unknown) => Promise<{ agent: { agentId: string } }>>;
/** The two pages as 2.0.1 beta 8 wrote them, for an agent "Ann" that drafts letters and for "Dana’s Assistant". */
const old = (f: string): string => readFileSync(new URL(`../fixtures/${f}`, import.meta.url), "utf8");
const AGENT = old("page-beta8-agent.md");
const ASSISTANT = old("page-beta8-assistant.md");
const LESSON = "- 2026-12-20: Write to Omar in Arabic, because he asked for it.";

test("the words of the default pages changed: put the print they had before in EARLIER, then today's here", () => {
  assert.deepEqual(
    [pagePrint(AGENT_MD_DEFAULT("Ann", "drafts letters")), pagePrint(ASSISTANT_AGENT_MD("Dana’s Assistant"))],
    ["1072324fad89e8ca", "c748216a9ed3880f"],
  );
});

test("an untouched earlier page becomes today's, and keeps its title, its job line and what it learned", () => {
  assert.equal(renewed(AGENT, "Ann"), AGENT_MD_DEFAULT("Ann", "drafts letters"));
  assert.equal(renewed(ASSISTANT, "Dana’s Assistant"), ASSISTANT_AGENT_MD("Dana’s Assistant"));
  assert.equal(renewed(`${ASSISTANT}${LESSON}\n`, "Dana’s Assistant"), `${ASSISTANT_AGENT_MD("Dana’s Assistant")}${LESSON}\n`);
  const mine = AGENT.replace("Your role: drafts letters.", "You write to clients, never to courts.").replace("# Ann", "# Ann of Letters");
  const now = renewed(mine, "Ann")!;
  assert.match(now, /^# Ann of Letters\n/);
  assert.match(now, /## Your job\nYou write to clients, never to courts\.\n/);
});

test("a page with one word of somebody's in it is not Vyre's any more, and neither is today's page", () => {
  for (const text of [
    AGENT.replace("take it from start to finish", "take it to the end"),
    `${AGENT}- Always copy Dana.\n`,
    AGENT.replace("## Safety", "- Call me Boss.\n\n## Safety"),
    AGENT.replace("- Work that fits that job is yours", "A second line about the job.\n- Work that fits that job is yours"),
    ASSISTANT.replace("Handles only.", ""),
    "",
    "# Ann\n",
    AGENT_MD_DEFAULT("Ann", "drafts letters"),
    ASSISTANT_AGENT_MD("Dana’s Assistant"),
  ])
    assert.equal(renewed(text, "Ann"), undefined, text.slice(0, 80));
  assert.ok(Object.keys(EARLIER).length >= 7);
});

test("at boot the untouched page is saved once as a new version and an edited one stays as it is", async () => {
  const hn = harness();
  const make = async (name: string, text: string): Promise<{ id: string; file: () => { fileId: string; versions: { text: string }[] } }> => {
    const { agent } = await h["agents.create"]!(hn.ctx, { name, role: "drafts letters", idempotencyKey: name });
    const md = String(hn.rows("SELECT * FROM agents_agent WHERE id = ?", agent.agentId)[0]!["agentMdFileId"]);
    hn.world.edit(md, text);
    return { id: agent.agentId, file: () => hn.world.files.get(md)! as never };
  };
  const ann = await make("Ann", `${AGENT}${LESSON}\n`);
  const bob = await make("Bob", `${AGENT}- Always copy Dana.\n`);
  assert.deepEqual(await upgradeStarterAgentMd(hn.ctx), [ann.id]);
  assert.equal(hn.world.text(ann.file().fileId), `${AGENT_MD_DEFAULT("Ann", "drafts letters")}${LESSON}\n`);
  assert.equal(ann.file().versions.at(-2)!.text, `${AGENT}${LESSON}\n`, "the old page stays in the history");
  assert.equal(hn.world.text(bob.file().fileId), `${AGENT}- Always copy Dana.\n`);
  assert.deepEqual(await upgradeStarterAgentMd(hn.ctx), []);
});

test("a title somebody chose stays, also one that ends in Assistant; only the assistant's own old title follows its name", () => {
  const titled = (page: string, title: string): string => page.replace(/^# .*/, `# ${title}`);
  const top = (text: string | undefined): string | undefined => text?.split("\n")[0];
  assert.equal(top(renewed(titled(AGENT, "Legal Assistant"), "Ann")), "# Legal Assistant");
  assert.equal(top(renewed(titled(ASSISTANT, "Boss Assistant"), "Dana’s Assistant")), "# Boss Assistant");
  assert.equal(top(renewed(titled(ASSISTANT, "Dana Assistant"), "Dana’s Assistant")), "# Dana’s Assistant");
});

test("the job line follows a changed role, and a line somebody wrote stays", () => {
  const page = AGENT_MD_DEFAULT("Ember", "count the invoices, then list every one");
  const next = followed(page, "count the invoices, then list every one", "Takes on jobs given to it in a chat.");
  assert.equal(next, AGENT_MD_DEFAULT("Ember", "Takes on jobs given to it in a chat."));
  assert.equal(followed(page.replace("count the invoices", "count the chairs"), "count the invoices, then list every one", "Other."), undefined);
});
