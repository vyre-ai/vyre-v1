// Which screens an address opens: 2.0 is the front, and an old address opens the same thing there or opens that place there.
import test from "node:test";
import assert from "node:assert/strict";
import { frontAddress, phoneAddress, leaveOld, PLACES, toFrontForSure } from "./front.ts";
import { PHONE_HOME, screenOfPlace } from "./phone-nav.ts";

const go = (at: string): string | null => {
  const u = new URL(at, "https://s.test");
  return frontAddress({ pathname: u.pathname, search: u.search, hash: u.hash });
};

test("GitHub sending an admin back after creating an app opens Settings with the code in the fragment", () => {
  assert.equal(go("/integrations/github/manifest?code=abc&state=ff"), "/v2/w/settings#github_app_code=abc&github_app_state=ff");
});

test("the plain address and the old front pages open 2.0", () => {
  for (const at of ["/", "/home", "/inbox", "/chat"]) assert.equal(go(at), "/v2", at);
  assert.equal(go("/?theme=dark"), "/v2?theme=dark");
});

test("a saved link to a thing opens the same thing in 2.0", () => {
  assert.equal(go("/chat#screen=chats.conversation&threadId=thr_1"), "/v2/c/thr_1");
  assert.equal(go("/chat#subject=thread:thr_2"), "/v2/c/thr_2");
  assert.equal(go("/files#subject=file:fil_1"), "/v2/w/file/fil_1");
  assert.equal(go("/files#subject=folder:fld_1"), "/v2/w/files/fld_1");
  assert.equal(go("/chat#subject=project:prj_1"), "/v2/p/prj_1");
  assert.equal(go("/automations#subject=automation:aut_1"), "/v2/w/loop/aut_1");
});

test("the link to a page an agent made opens that page in 2.0", () => {
  // the server sends /a/<id> here (host/src/routes/public-path.ts)
  assert.equal(go("/#subject=artifact:sit_abc"), "/v2/w/file/sit_abc");
});

test("an old address of a mail conversation opens it in 2.0 Mail", () => {
  assert.equal(go("/inbox#subject=conversation:cnv_1"), "/v2/w/mail/cnv_1");
  assert.equal(go("/open/conversation/cnv_1"), "/v2/w/mail/cnv_1");
});

test("a mail or notification link opens its thing in 2.0", () => {
  assert.equal(go("/open/thread/thr_1"), "/v2/c/thr_1");
  assert.equal(go("/open/message/thr_1/msg_2"), "/v2/c/thr_1");
  assert.equal(go("/open/file/fil_1"), "/v2/w/file/fil_1");
});

test("a link to a record, a task or a channel opens 2.0, which asks the Space where it is", () => {
  assert.equal(go("/open/record/rec_1"), "/v2/open/record/rec_1");
  assert.equal(go("/records#subject=record:rec_1"), "/v2/open/record/rec_1");
  assert.equal(go("/open/task/tsk_1"), "/v2/open/task/tsk_1");
  assert.equal(go("/chat#subject=task:tsk_1"), "/v2/open/task/tsk_1");
  assert.equal(go("/open/channel/chn_1"), "/v2/open/channel/chn_1");
  assert.equal(go("/v2/open/record/rec_1"), null, "and that address is not sent on again");
});

test("a link to an agent opens it in Team", () => {
  assert.equal(go("/open/agent/agt_1"), "/v2/w/team/agt_1");
  assert.equal(go("/chat#subject=agent:agt_1"), "/v2/w/team/agt_1");
  assert.equal(go("/open/post/pst_1"), "/v2/w/forum/at/pst_1", "a notice about a Forum post opens the post");
});

test("the pages a mail of Vyre names open in 2.0: the Inbox is Home, deleting a Space is in Settings", () => {
  assert.equal(go("/open/place/inbox"), "/v2");
  assert.equal(go("/open/place/console"), "/v2/w/sys/general");
  assert.equal(go("/open/place/files"), "/v2/w/files");
  assert.equal(go("/open/place/nothing_we_know"), "/v2");
});

test("a place with a 2.0 home opens there", () => {
  assert.equal(go("/files"), "/v2/w/files");
  assert.equal(go("/records"), "/v2/w/data");
  assert.equal(go("/settings"), "/v2/w/settings");
  assert.equal(go("/vault"), "/v2/w/vault");
  assert.equal(go("/automations"), "/v2/w/autos");
  assert.equal(go("/agents"), "/v2/w/team");
});

test("only the Console stays on its old page", () => {
  assert.equal(go("/console"), null);
  leaveOld();
});

test("an old link 2.0 has no screen for opens 2.0 at that place, never an old page", () => {
  assert.equal(go("/chat#screen=chats.notes&noteId=n1"), "/v2");
  assert.equal(go("/settings#screen=settings.devices"), "/v2/w/settings");
  assert.equal(go("/files?theme=dark#folder=f1"), "/v2/w/files?theme=dark");
  assert.equal(go("/records#subject=invoice:inv_1"), "/v2/w/data");
  assert.equal(go("/open/note/n1"), "/v2");
  assert.equal(go("/open/site/sit_abc"), "/v2/w/file/sit_abc", "a website by its id is a page the file window shows");
});

test("?old keeps any address on the old screens", () => {
  for (const at of ["/?old", "/chat?old", "/files?old#subject=file:fil_1", "/claim/clm_1?old"]) assert.equal(go(at), null, at);
});

test("setup opens the 2.0 setup; addresses with a page of their own are left alone", () => {
  assert.equal(go("/claim/clm_1#k=2"), "/v2/claim/clm_1#k=2");
  for (const at of ["/v2", "/v2/c/thr_1", "/join/abc", "/oauth/callback", "/oauth/allow", "/chrome/connect", "/open/site/docs", "/nothing-we-know"])
    assert.equal(go(at), null, at);
});

test("a tab that asked for the old screens keeps them until it goes back", () => {
  const kept = new Map<string, string>();
  (globalThis as { sessionStorage?: unknown }).sessionStorage = {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  };
  assert.equal(go("/chat?old"), null);
  assert.equal(go("/files"), null, "the next address in this tab is old too");
  leaveOld();
  assert.equal(go("/files"), "/v2/w/files");
  delete (globalThis as { sessionStorage?: unknown }).sessionStorage;
});

test("an old page stays old through its own reloads and moves, until the plain address or a link is opened again", () => {
  const kept = new Map<string, string>();
  const had = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  Object.defineProperty(globalThis, "sessionStorage", { configurable: true, value: { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => void kept.set(k, v), removeItem: (k: string) => void kept.delete(k) } });
  try {
    assert.equal(go("/console"), null);
    // the old screens rewrite that address to /chat, and a reload there must not jump to 2.0
    assert.equal(go("/chat"), null);
    assert.equal(go("/files"), null);
    assert.equal(go("/open/thread/thr_1"), "/v2/c/thr_1", "a link is a fresh start");
    assert.equal(go("/"), "/v2");
    assert.equal(go("/chat"), "/v2", "the plain address ended the stay");
    assert.equal(go("/chat#screen=chats.notes&noteId=n1"), "/v2");
    assert.equal(go("/console"), null);
    assert.equal(go("/v2/w/files"), null);
    assert.equal(go("/files"), "/v2/w/files", "going to 2.0 ended the stay");
  } finally {
    if (had) Object.defineProperty(globalThis, "sessionStorage", had);
    else delete (globalThis as { sessionStorage?: unknown }).sessionStorage;
  }
});

test("a link that carries a company key opens the new screens and keeps the key", () => {
  globalThis.sessionStorage?.clear();
  const key = "#box=" + "b".repeat(43);
  assert.equal(frontAddress({ pathname: "/", search: "", hash: key }), "/v2" + key);
  assert.equal(frontAddress({ pathname: "/chat", search: "", hash: key }), "/v2" + key);
});

test("on a phone, an old link opens its screen, one automation too", () => {
  const before = globalThis.matchMedia;
  globalThis.matchMedia = ((q: string) => ({ matches: q === "(max-width: 640px)" })) as typeof globalThis.matchMedia;
  try {
    assert.equal(go("/open/automation/a1"), "/v2/w/loop/a1");
    assert.equal(go("/automations"), "/v2/w/autos");
    assert.equal(go("/agents"), "/v2/w/team");
    assert.equal(go("/sites"), "/v2/w/apps");
    assert.equal(go("/forms"), "/v2/w/apps");
    assert.equal(go("/files"), "/v2/w/files");
    assert.equal(go("/settings"), "/v2/w/settings");
    assert.equal(go("/open/file/f1"), "/v2/w/file/f1");
  } finally {
    globalThis.matchMedia = before;
  }
});

test("on a phone, no old address in the whole table lands on Home without a word", () => {
  const g = globalThis as { matchMedia?: (q: string) => { matches: boolean } };
  const before = g.matchMedia;
  g.matchMedia = () => ({ matches: true });
  try {
    for (const [old, place] of Object.entries(PLACES)) {
      leaveOld();
      const to = frontAddress({ pathname: `/${old}`, search: "", hash: "" });
      // no phone screen: the old page stays. Otherwise the phone has to show that thing, and only a front page is Home.
      if (to === null || place === "") continue;
      assert.notDeepEqual(screenOfPlace(to.replace(/^\/v2\/?/, "")), PHONE_HOME, `/${old} on a phone opens Home`);
    }
  } finally {
    g.matchMedia = before;
  }
});

test("a saved link to the task list opens the new Tasks, one to the calendar the new Calendar; ?old opens that very page on the old screens", () => {
  leaveOld();
  // 1.0 has no page of its own at these addresses: the calendars are in Inbox, the task list is a screen of Chats
  assert.equal(go("/tasks"), "/v2/w/tasks");
  assert.equal(go("/chat#screen=tasks.my-work"), "/v2/w/tasks", "the address the old button had");
  assert.equal(go("/calendar"), "/v2/w/calendar");
  assert.equal(go("/tasks"), "/v2/w/tasks", "also in a tab that stands on an old page");
  assert.equal(go("/tasks?old"), "/chat?old#screen=tasks.my-work", "the lines in Settings");
  assert.equal(go("/calendar?old"), "/mail?old");
  assert.equal(go("/chat?old#screen=tasks.my-work"), null, "and it stays there");
  leaveOld();
});

test("on a phone, reloading Automations, Team or Apps shows that screen again, not Home", () => {
  for (const [place, surface] of [["w/autos", "autos"], ["w/team", "team"], ["w/apps", "app"], ["w/apps/apps", "app"]] as const)
    assert.equal(screenOfPlace(place).surface, surface, place);
});

test("a move the browser dropped is asked for again, a few times and further apart, and not after the page has moved on", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const asked: string[] = [];
  const g = globalThis as { location?: unknown };
  const before = Object.getOwnPropertyDescriptor(g, "location");
  Object.defineProperty(g, "location", { configurable: true, value: { replace: (u: string) => asked.push(u) } });
  try {
    const stop = toFrontForSure();
    assert.deepEqual(asked, ["/v2"], "at once");
    t.mock.timers.tick(1_000);
    assert.equal(asked.length, 2, "the first was dropped");
    t.mock.timers.tick(60_000);
    assert.equal(asked.length, 4, "never without end");
    stop();
    const second = toFrontForSure();
    second();
    t.mock.timers.tick(60_000);
    assert.equal(asked.length, 5, "stopped when the page goes elsewhere");
  } finally {
    if (before) Object.defineProperty(g, "location", before);
    else delete g.location;
  }
});

test("a phone sent off an old page opens the same thing in the new screens", () => {
  assert.equal(phoneAddress({ pathname: "/open/file/fil_1", search: "?old", hash: "" }), "/v2/w/file/fil_1");
  assert.equal(phoneAddress({ pathname: "/vault", search: "", hash: "" }), "/v2/w/vault");
  assert.equal(phoneAddress({ pathname: "/console", search: "", hash: "" }), "/v2");
});
