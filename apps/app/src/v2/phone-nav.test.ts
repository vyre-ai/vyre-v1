// Which screen a press or an address means on the phone.
import assert from "node:assert/strict";
import test from "node:test";
import { WINDOW_KINDS } from "../../../../ui/src/v2/shell/stage.ts";
import { PHONE_HOME, barTitle, phoneTarget, placeOfScreen, screenFrom, screenOfPlace } from "./phone-nav.ts";

test("a chat from search and a link to a chat both open that chat, and keep its address", () => {
  const chat = { surface: "phone", view: "thread", id: "c:thr_1" };
  assert.deepEqual(phoneTarget({ kind: "chat", id: "thr_1" }), chat);
  assert.deepEqual(screenOfPlace("c/thr_1"), chat);
  assert.equal(placeOfScreen(chat), "c/thr_1");
});

test("search results for files, records and library items open their screens", () => {
  for (const kind of ["files", "data", "library"]) assert.deepEqual(phoneTarget({ kind, id: "x" }), { surface: kind, view: "", id: "x" });
});

test("Open the full record on the phone opens the record screen", () => {
  assert.deepEqual(phoneTarget({ kind: "ledger", id: "all" }), { surface: "ledger", view: "", id: "all" });
});

test("Activity with no run named opens the whole record, not a run that does not exist", () => {
  assert.deepEqual(screenOfPlace("w/ledger"), { surface: "ledger", view: "", id: "all" });
  assert.deepEqual(phoneTarget({ kind: "ledger", id: "run_1" }), { surface: "ledger", view: "", id: "run_1" });
});

test("a page that does not say its own name has it in the bar, and no page says it twice", () => {
  const names = (kinds: string[]) => kinds.map((k) => barTitle(screenOfPlace(`w/${k}`)));
  assert.deepEqual(names(["files", "data", "ledger", "vault", "team", "computers"]), ["Files", "Data", "Activity", "Vault", "Team", "Compute Manager"]);
  assert.deepEqual(names(["calendar", "tasks", "autos", "settings", "library", "apps", "forum", "mail"]), ["Calendar", "Tasks", "Automations", "Settings", "Library", "Apps", "Forum", ""]);
});

test("an old link rewritten to a tool window opens that screen on the phone, not Home", () => {
  assert.deepEqual(screenOfPlace("w/file/f1"), { surface: "view", view: "", id: "f1" });
  assert.deepEqual(screenOfPlace("w/files/d1"), { surface: "files", view: "", id: "d1" });
  for (const kind of ["files", "data", "vault", "settings"]) assert.equal(screenOfPlace(`w/${kind}`).surface, kind, kind);
  assert.deepEqual(screenOfPlace("w/mail"), { surface: "phone", view: "mail", id: "" });
});

test("one automation opens its own page from Search, the list and a saved link; without one it is the list", () => {
  const one = { surface: "run", view: "loop", id: "aut_1" };
  assert.deepEqual(phoneTarget({ kind: "loop", id: "aut_1" }), one);
  assert.deepEqual(screenOfPlace("w/loop/aut_1"), one);
  assert.deepEqual(phoneTarget({ kind: "loop" }), { surface: "phone", view: "running", id: "" });
});

test("your tasks open over the phone, from a project and from a saved link", () => {
  const tasks = { surface: "tasks", view: "", id: "" };
  assert.deepEqual(phoneTarget({ kind: "tasks" }), tasks);
  assert.deepEqual(screenOfPlace("w/tasks"), tasks);
});

test("a broken address is Home, not a crash", () => {
  assert.doesNotThrow(() => screenOfPlace("p/%E0%A4%A"));
});

// the phone itself, the desktop around the windows, and a project's room (which has the addresses p/ and c/) are not windows of their own
const NOT_A_WINDOW = new Set(["phone", "shell", "room"]);

test("every window the desktop can open also opens from its address on the phone, never Home", () => {
  assert.equal(WINDOW_KINDS.includes("dashboard") && WINDOW_KINDS.includes("apps"), true);
  for (const kind of WINDOW_KINDS)
    if (!NOT_A_WINDOW.has(kind)) assert.notDeepEqual(screenOfPlace(`w/${kind}`), PHONE_HOME, kind);
});

test("reloading Forum, Dashboard, Goal or Learn on a phone shows that screen again, with what was open in it", () => {
  for (const kind of ["forum", "dashboard", "goal", "learn"]) assert.equal(screenOfPlace(`w/${kind}`).surface, kind);
  assert.deepEqual(screenOfPlace("w/forum/pst_1"), { surface: "forum", view: "", id: "pst_1" });
  assert.deepEqual(screenOfPlace("w/goal/prj_1"), { surface: "goal", view: "", id: "prj_1" });
});

test("the way back from an old page opens the phone screen it names, and nothing made up", () => {
  assert.deepEqual(screenFrom("?phone=phone~mail~"), { surface: "phone", view: "mail", id: "" });
  assert.deepEqual(screenFrom("?phone=phone~thread~c%3Athr_1"), { surface: "phone", view: "thread", id: "c:thr_1" });
  for (const bad of ["", "?phone=", "?phone=%3Cimg%3E~x~y"]) assert.equal(screenFrom(bad), null, bad);
});

test("an agent or a person pressed anywhere leads to your chat with them", () => {
  for (const kind of ["agent", "person"]) assert.deepEqual(phoneTarget({ kind, id: "x_1" }), { surface: "phone", view: "talk", id: `${kind}:x_1` });
});

test("Team in the account sheet opens the team page, where an agent is made", () => {
  assert.deepEqual(phoneTarget({ kind: "settings", id: "members" }), { surface: "team", view: "", id: "" });
});

test("AI accounts, in the account sheet and under an answer that failed, opens AI accounts and not the first page of Settings", () => {
  assert.deepEqual(phoneTarget({ kind: "settings", id: "ai" }), phoneTarget({ kind: "ai" }));
  assert.notDeepEqual(phoneTarget({ kind: "settings", id: "ai" }), phoneTarget({ kind: "settings" }));
});

test("Replace the key opens the page of the account that was refused, where its key is changed", () => {
  assert.deepEqual(phoneTarget({ kind: "settings", id: "ai", at: "prv_7" }), { surface: "settings", view: "settings", id: "prv_7" });
});

test("the people page of Settings opens on the people, from your list and from the Team page's invite", () => {
  for (const view of ["members", "team"]) assert.deepEqual(phoneTarget({ kind: "settings", view }), { surface: "settings", view: "members", id: "" });
});

test("your Spaces open on the phone's own account sheet", () => {
  assert.deepEqual(phoneTarget({ kind: "spaces" }), { surface: "phone", view: "account", id: "" });
});

test("the address of one agent or person opens their page on the phone, not the list", () => {
  assert.deepEqual(screenOfPlace("w/team/agt_1"), { surface: "team", view: "", id: "agt_1" });
  assert.deepEqual(screenOfPlace("w/team"), { surface: "team", view: "", id: "" });
  // what an agent did: the same link, and the same press on a face, as on a computer
  assert.deepEqual(screenOfPlace("w/team/agt_1/on/work"), { surface: "team", view: "work", id: "agt_1" });
  assert.deepEqual(phoneTarget({ kind: "team", id: "agt_1", view: "work" }), { surface: "team", view: "work", id: "agt_1" });
});

test("Chats on Home opens the search screen with chats alone", () => {
  assert.deepEqual(phoneTarget({ kind: "chats" }), { surface: "phone", view: "find", id: "chats" });
});

test("the Forum line in the phone menu opens a screen", () => {
  const to = phoneTarget({ kind: "forum" });
  assert.ok(to && to !== "back", "a press on Forum goes somewhere");
});

test("Huddle on a phone opens the real call screen, the one that starts a call and has a microphone", () => {
  assert.deepEqual(phoneTarget({ kind: "huddle", id: "thr_1", view: "huddle" }), { surface: "huddle", view: "huddle", id: "thr_1" });
  // the sample phone has no thread of its own: it stays on the phone page
  assert.deepEqual(phoneTarget({ kind: "huddle", id: "calls", view: "huddle" }), { surface: "phone", view: "huddle", id: "calls" });
});

test('a task pressed in a chat opens the tasks page at that task, as it does on a wide screen', () => {
  assert.deepEqual(phoneTarget({ kind: 'task', id: 'tsk_1' }), { surface: 'tasks', view: '', id: 'tsk_1' });
});

test("Make this an agent keeps the chat it was pressed in", () => {
  assert.deepEqual(phoneTarget({ kind: "team", id: "new", view: "chat:thr_1" }), { surface: "team", view: "chat:thr_1", id: "new" });
});

test("the count beside the mail icon opens the shared Waiting list over the phone", () => {
  assert.deepEqual(phoneTarget({ kind: "mail", view: "wait" }), { surface: "mail", view: "wait", id: "" });
  assert.deepEqual(phoneTarget({ kind: "mail" }), { surface: "phone", view: "mail", id: "" });
});
