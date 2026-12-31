// The first thing a new company sees on Home: what Vyre does for you, and three things to press. Gone with the first project.
import assert from "node:assert/strict";
import test from "node:test";
import { askOf, beginHtml, startInBox } from "./begin.ts";
import { helloOf } from "./shell/assistant.ts";
import { viewHome } from "./phone/home.ts";
import { wallHtml } from "./shell/view.ts";

const words = (html: string): string => html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
const wall = (o: object = {}): string => wallHtml({ projects: [], screens: [{ name: "Home", items: [] }], screen: 0, openAsk: null, needs: 0, ...o } as never);
const phone = (o: object = {}): string => viewHome({ space: "Fresh Co", needs: 0, messages: 0, cards: [], placeholder: "Ask or start anything", ...o } as never, "", "A");
const SAID = /Tell Vyre what you want done\./;
const THREE = ["Make an agent that", "Set a goal", "Bring in your files"];

test("an empty Home says what Vyre does and offers three things to press", () => {
  for (const [html, act] of [[wall(), "data-act"], [phone(), "data-a"]] as const) {
    assert.match(words(html), SAID);
    for (const t of THREE) assert.match(words(html), new RegExp(t));
    for (const b of ["agent", "goal", "files"]) assert.match(html, new RegExp(`${act}="begin" data-b="${b}"`));
    assert.doesNotMatch(words(html), /Nothing needs you|Nothing on this screen/);
  }
});

test("only what stops the agents stays above it; the other first steps wait", () => {
  const items = [{ key: "connect_ai_account", title: "c", done: false }, { key: "invite_someone", title: "i", done: false }];
  const html = words(wall({ checklist: { visible: true, items } }));
  assert.match(html, /Connect an AI account/);
  assert.doesNotMatch(html, /Invite someone|Getting started/);
  assert.match(html, SAID);
});

test("it is gone with the first project, and not there while nothing is known", () => {
  const project = { id: "p", short: "P", title: "Book 10 demo calls", team: [], num: "", of: "", trend: "On pace", ask: null };
  assert.doesNotMatch(wall({ projects: [project] }), SAID);
  assert.doesNotMatch(wall({ needs: null }), SAID);
  assert.doesNotMatch(wall({ down: "failed", needs: null }), SAID);
  assert.doesNotMatch(phone({ cards: [{ id: "p", n: "Demo calls", who: [], line: "", ask: null }] }), SAID);
});

test("what needs you still comes first, with no project yet", () => {
  assert.match(words(phone({ needs: 2 })), /2 things need you/);
  assert.match(words(wall({ needs: 2 })), /Two things need you/);
});

test("the two beginnings swap, and words a person wrote stay, behind the beginning", () => {
  assert.equal(startInBox("agent", ""), "Make an agent that ");
  assert.equal(startInBox("goal", "Make an agent that "), "Set a goal to ");
  assert.equal(startInBox("goal", "Answer every customer reply the same day"), "Set a goal to answer every customer reply the same day");
  assert.equal(startInBox("agent", "Set a goal to answer every reply"), "Make an agent to answer every reply");
  assert.equal(startInBox("goal", "QBR intake in a day"), "Set a goal to QBR intake in a day");
});

test("with an agent and no project, Home names the agent and the next step is a goal", () => {
  const made = [{ id: "agent_nora", name: "Nora", status: "asleep", face: "" }];
  for (const [html, act] of [[wall({ made }), "data-act"], [phone({ made }), "data-a"]] as const) {
    assert.match(words(html), /Now give Nora a goal\./);
    assert.match(words(html), /Nora is ready\. Tell Nora what to do\./);
    assert.match(html, new RegExp(`${act}="begin" data-b="meet" data-id="agent_nora"`));
    assert.ok(html.indexOf("data-b=\"goal\"") < html.indexOf("data-b=\"agent\""), "a goal comes first");
  }
});

test("with many agents, three are named and the rest are one press away", () => {
  const made = Array.from({ length: 300 }, (_, i) => ({ id: `a${i}`, name: `Agent ${i}`, status: "working", face: "" }));
  const html = wall({ made });
  assert.equal([...html.matchAll(/data-b="meet"/g)].length, 3);
  assert.match(words(html), /All 300 agents/);
});

test("with no AI account an agent is asleep, not ready", () => {
  const nova = [{ id: "a1", name: "Nova", status: "idle", face: "" }];
  assert.match(beginHtml("data-a", nova), /Nova is ready\. Tell Nova what to do\./);
  const html = beginHtml("data-a", nova, true);
  assert.match(html, /Nova is asleep\. It needs an AI account\./);
  assert.doesNotMatch(html, /is ready/);
});

const hello = { name: "Juno", said: "I run a small bakery and I am behind on answering my <customers>" };

test("a person who has no agent of their own yet is met by name, with their own words and one press to begin", () => {
  for (const [html, act] of [[wall({ hello }), "data-act"], [phone({ hello }), "data-a"]] as const) {
    assert.match(words(html), /Juno is ready\. You said: .I run a small bakery and I am behind on answering my &lt;customers&gt;./);
    assert.match(words(html), /Ask Juno where to start/);
    assert.match(html, new RegExp(`${act}="begin" data-b="start"`));
    assert.doesNotMatch(words(html), SAID);
    for (const t of THREE) assert.match(words(html), new RegExp(t));
  }
});

test("with no AI account there is nothing to ask yet, and a made agent is named as before", () => {
  const noAi = { visible: true, items: [{ key: "connect_ai_account", title: "c", done: false }] };
  assert.doesNotMatch(wall({ hello, checklist: noAi }), /data-b="start"/);
  assert.doesNotMatch(wall({ hello, made: [{ id: "a", name: "Nora", status: "asleep" }] }), /data-b="start"/);
});

test("what is sent is what they said, and a question", () => {
  assert.equal(askOf({ name: "Juno", said: "I run a bakery." }), "I run a bakery. Where should we start?");
});

test("their words are the first line of their own Memory about themselves; with none, or no Assistant, there is no greeting", () => {
  const juno = [{ agentId: "a", kind: "assistant", name: "Juno" }];
  assert.deepEqual(helloOf(juno, { private: [{ text: "I am working on Ovens." }, { text: "I run a bakery." }] }), { name: "Juno", said: "I run a bakery" });
  assert.equal(helloOf(juno, { private: [] }), undefined);
  assert.equal(helloOf([], { private: [{ text: "I run a bakery" }] }), undefined);
  assert.equal(helloOf(juno, undefined), undefined);
});
