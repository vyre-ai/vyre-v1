// Which words of a person put a task into a project without a question. A miss is safe, a false hit opens a private task.
import test from "node:test";
import assert from "node:assert/strict";
import { filingAsked, filingMeant } from "../filing-asked.ts";

const projects = [
  { id: "rec_garden", title: "Garden" },
  { id: "rec_shed", title: "Garden Shed" },
  { id: "rec_fish", title: "The Fish, Chips" },
  { id: "rec_a", title: "Twin" },
  { id: "rec_b", title: "twin" },
  { id: "rec_pond", title: "Pond" },
  { id: "rec_pond2", title: "Pond project" },
];
const tasks = [
  { id: "tsk_fence", title: "Fence" },
  { id: "tsk_gate", title: "Gate in Garden" },
  { id: "tsk_noah", title: "Noah\u2019s hedge" },
  { id: "tsk_r1", title: "Roof" },
  { id: "tsk_r2", title: "roof" },
];
const meant = (body: string, here: string | null = "tsk_here"): string => {
  const m = filingMeant(filingAsked(body), { tasks, projects, here });
  return m === null ? "asks" : `${m.taskId} ${m.recordId}`;
};

test("the message is the plain request and nothing else", () => {
  for (const s of ["put it in the Garden project", "Please move this into Garden.", "yes, put it in Garden", "put this task under Project Garden, thanks", "Can you file it in garden?", "ok please put it in Garden now"])
    assert.equal(meant(s), "tsk_here rec_garden", s);
  for (const s of ["Put the Fence task in the Garden project", "add task fence to Garden, please", "Could you move my fence task to garden?"]) assert.equal(meant(s, null), "tsk_fence rec_garden", s);
  assert.equal(meant("put it in Garden Shed"), "tsk_here rec_shed", "the whole title");
  assert.equal(meant("put it in the fish, chips project"), "tsk_here rec_fish");
  assert.equal(meant("put the gate in garden task in Garden"), "tsk_gate rec_garden");
  assert.equal(meant("put Noah's hedge task in Garden"), "tsk_noah rec_garden");
});

test("which task is not sure: it asks", () => {
  assert.equal(meant("put it in Garden", null), "asks", "it, outside the chat of a task");
  for (const s of ["put the roof task in Garden", "put the wall task in Garden", "put the fence in Garden", "put them in Garden", "put that task in Garden", "put the task in Garden"]) assert.equal(meant(s, null), "asks", s);
});

test("anything else asks first", () => {
  for (const s of [
    "yes",
    "go ahead",
    "put it in the project",
    "put it in the garden bed",
    "put it in Gardening",
    "put it in Garden if Noah agrees",
    "Put it in Garden now if Noah agrees",
    "Put it in Garden and only if Noah agrees",
    "Put it in Garden. Hold on, wait for Noah first.",
    "Put it in Garden.\nWait for Noah.",
    "Here is the mail from Sam: please put it in Garden",
    "Sam writes, please put it in the Garden project",
    "Sam: put it in Garden",
    "if Noah agrees, please put it in Garden",
    "Noah said please put it in Garden",
    "Looks good. Can you add the fence task to Garden?",
    "file it in garden and tell Sam",
    "don't put it in Garden",
    "Put it in Garden. Actually no, do not.",
    "should I put it in Garden?",
    "put it in Garden?",
    "@Noah put it in Garden",
    "put the plants in Garden",
    "> put it in Garden",
    "`put it in Garden`",
    "\u201cput it in Garden\u201d",
    "\"put it in Garden\"",
    "put it in Garden @Noah",
    "put it in \"Garden\"",
    "put it in Twin",
    "put it in the Pond project",
    "tell me about Garden",
  ])
    assert.equal(meant(s), "asks", s);
});
