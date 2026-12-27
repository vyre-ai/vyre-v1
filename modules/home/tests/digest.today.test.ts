// Today's routines and the first-run checklist (spec 3.1 Layout).
import test from "node:test";
import assert from "node:assert/strict";
import { harness } from "../fixtures/db.ts";
import type { Harness } from "../fixtures/db.ts";
import { alice, bob, hex, NOW, MINUTE, HOUR } from "../fixtures/seed.ts";
import { nextCron, parseCron } from "../../../lib/clock.ts";

const MIDNIGHT = Date.UTC(2025, 9, 9); // NOW is 08:53:20 UTC on 9 October 2025
const intake = hex("agt", 1);
const scout = hex("agt", 2);
const rtn = (n: number): string => `rtn_${n.toString(16).padStart(32, "0")}`;

function world(h: Harness, over: { tz?: string; runs?: unknown[]; next?: Record<string, number[]> } = {}): void {
  h.callee("settings.get", () => ({ row: { value: over.tz ?? "UTC" } }));
  h.callee("agents.list", () => ({
    agents: [
      { agentId: intake, ownerId: alice.id },
      { agentId: scout, ownerId: alice.id },
      { agentId: hex("agt", 3), ownerId: bob.id },
    ],
  }));
  h.callee("agents.routines.list", (i) => ({
    routines: [
      ...(i.agentId === intake
        ? [
            {
              routineId: rtn(1),
              agentId: intake,
              title: "Morning inbox",
              cron: "0 7 * * *",
              prompt: "Sort the inbox",
              enabled: true,
            },
            {
              routineId: rtn(2),
              agentId: intake,
              title: "Switched off",
              cron: "0 8 * * *",
              prompt: "x",
              enabled: false,
            },
          ]
        : []),
      ...(i.agentId === scout
        ? [
            {
              routineId: rtn(3),
              agentId: scout,
              title: "Evening digest",
              cron: "0 18 * * *",
              prompt: "Summarise the day",
              enabled: true,
            },
          ]
        : []),
    ],
  }));
  h.callee("runs.list", () => ({ runs: over.runs ?? [] }));
  h.callee("scheduler.next_times", (i) => ({ times: (over.next ?? {})[i.cron] ?? [] }));
}
const run = (n: number, over: Record<string, unknown>) => ({
  id: hex("run", n),
  kind: "routine",
  owner: alice.id,
  status: "succeeded",
  startedAt: MIDNIGHT + 7 * HOUR,
  ...over,
});

test("routines today: results of the ones that ran, then the times still to come, in time order", async () => {
  const h = harness();
  world(h, {
    runs: [run(1, { name: "Morning inbox", summary: "12 emails sorted", endedAt: MIDNIGHT + 7 * HOUR + MINUTE })],
    next: { "0 18 * * *": [MIDNIGHT + 18 * HOUR, MIDNIGHT + 42 * HOUR] },
  });
  const r = await h.call("home.routines_today", {}, alice);
  assert.deepEqual(r.routines, [
    {
      agentId: intake,
      routineId: rtn(1),
      title: "Morning inbox",
      at: MIDNIGHT + 7 * HOUR,
      state: "done",
      runId: hex("run", 1),
      resultLine: "12 emails sorted",
    },
    { agentId: scout, routineId: rtn(3), title: "Evening digest", at: MIDNIGHT + 18 * HOUR, state: "scheduled" },
  ]);
  const asked = h.calls.find((c) => c.cap === "runs.list")!.input;
  assert.deepEqual(asked, { scope: "mine", kinds: ["routine"], since: MIDNIGHT, limit: 500 });
  assert.deepEqual(
    h.calls.filter((c) => c.cap === "agents.routines.list").map((c) => c.input.agentId),
    [intake, scout],
    "only the agents I own, and only their enabled routines are listed",
  );
});

test("running, done and failed come from the Run's status, with its result line", async () => {
  const h = harness();
  world(h, {
    runs: [
      run(1, { name: "Morning inbox", status: "running", startedAt: MIDNIGHT + 6 * HOUR }),
      run(2, { name: "Morning inbox", status: "failed", summary: "Mail was down", startedAt: MIDNIGHT + 7 * HOUR }),
      run(3, { name: "Evening digest", status: "stopped", startedAt: MIDNIGHT + 8 * HOUR }),
      run(4, { name: "Not one of mine", startedAt: MIDNIGHT + 9 * HOUR }),
      run(5, { name: "Morning inbox", status: "waiting", startedAt: MIDNIGHT + HOUR }),
    ],
  });
  const r = await h.call("home.routines_today", {}, alice);
  assert.deepEqual(
    r.routines.map((x: { title: string; state: string }) => `${x.title}:${x.state}`),
    ["Morning inbox:running", "Morning inbox:running", "Morning inbox:failed", "Evening digest:failed"],
  );
  assert.equal(r.routines[2].resultLine, "Mail was down");
});

test("the day is the person's own: in Karachi, the next times of the evening routine fall in today only up to local midnight", async () => {
  const h = harness();
  // NOW is 13:53 on 9 October in Karachi (UTC+5): local midnight is 19:00 UTC the day before and 19:00 UTC today
  const localMidnightNext = Date.UTC(2025, 9, 9, 19, 0);
  world(h, { tz: "Asia/Karachi", next: { "0 18 * * *": [Date.UTC(2025, 9, 9, 13, 0), localMidnightNext + HOUR] } });
  const r = await h.call("home.routines_today", {}, alice);
  assert.deepEqual(
    r.routines.map((x: { at: number }) => x.at),
    [Date.UTC(2025, 9, 9, 13, 0)],
    "a time after local midnight is tomorrow",
  );
  assert.equal(h.calls.find((c) => c.cap === "runs.list")!.input.since, Date.UTC(2025, 9, 8, 19, 0));
  assert.equal(
    h.calls.find((c) => c.cap === "scheduler.next_times")!.input.tz,
    "UTC",
    "a routine from 1.0 has no zone and stays on UTC; the person's zone only draws the day",
  );
});

test("a routine saved at 04:00 UTC reads 09:00 for a person in Karachi, today", async () => {
  // 06:00 in Karachi on 9 October 2025. The routine is "0 4 * * *" in UTC: the scheduler answers with the instants of that cron, as the real one does.
  const now = Date.UTC(2025, 9, 9, 1, 0);
  const h = harness({ now });
  world(h, { tz: "Asia/Karachi" });
  h.callee("agents.routines.list", (i) => ({
    routines:
      i.agentId === intake
        ? [
            {
              routineId: rtn(1),
              agentId: intake,
              title: "Morning inbox",
              cron: "0 4 * * *",
              prompt: "x",
              enabled: true,
            },
          ]
        : [],
  }));
  h.callee("scheduler.next_times", (i) => {
    const times: number[] = [];
    for (let at = now; times.length < i.count; ) {
      const t = nextCron(parseCron(i.cron)!, i.tz, at);
      if (t === undefined) break;
      times.push(t);
      at = t;
    }
    return { times };
  });
  const r = await h.call("home.routines_today", {}, alice);
  assert.deepEqual(
    r.routines.map((x: { title: string; at: number }) => [x.title, x.at]),
    [["Morning inbox", Date.UTC(2025, 9, 9, 4, 0)]],
    "04:00 UTC is 09:00 in Karachi; read in the person's zone it was 04:00 there, which is yesterday evening in UTC and tomorrow after local midnight",
  );
});

test("a routine that keeps a zone is asked for on that clock, whatever the zone of the person who looks", async () => {
  const h = harness();
  world(h, { tz: "Asia/Karachi" });
  h.callee("agents.routines.list", (i) => ({
    routines:
      i.agentId === intake
        ? [{ routineId: rtn(1), agentId: intake, title: "Numbers", cron: "0 9 * * *", tz: "America/New_York", prompt: "x", enabled: true }]
        : [],
  }));
  h.callee("scheduler.next_times", (i) => ({ times: i.tz === "America/New_York" ? [Date.UTC(2025, 9, 9, 13, 0)] : [] }));
  const r = await h.call("home.routines_today", {}, alice);
  assert.deepEqual(
    r.routines.map((x: { at: number }) => x.at),
    [Date.UTC(2025, 9, 9, 13, 0)],
  );
});

test("an unreadable time zone setting does not stop Home: UTC is used", async () => {
  const h = harness();
  world(h);
  h.callee("settings.get", () => {
    throw new Error("settings down");
  });
  assert.deepEqual((await h.call("home.routines_today", {}, alice)).routines, []);
  assert.equal(h.calls.find((c) => c.cap === "runs.list")!.input.since, MIDNIGHT);
});

// ---- checklist ----

const steps = (done: string[], dismissed = false) => ({
  dismissed,
  steps: [
    ["import", "Import your data"],
    ["photo_title", "Add a photo and title"],
    ["connect_mailbox", "Connect your mailbox and calendar"],
    ["meet_assistant", "Meet your assistant"],
    ["first_project", "Open your first project"],
  ].map(([key, title]) => ({ key, title, done: done.includes(key!) })),
});

const ai = (h: ReturnType<typeof harness>, providers: unknown[], people: { status: string }[]) => {
  h.callee("providers.list", () => ({ providers }));
  h.callee("members.list", () => ({ people }));
};

test("checklist: AI account first and Invite someone last, each done from what exists", async () => {
  const h = harness();
  h.callee("spaces.onboarding.get", () => steps([]));
  ai(h, [], [{ status: "active" }]);
  let r = await h.call("home.checklist", {}, alice);
  assert.deepEqual(
    r.items.map((i: { key: string; done: boolean }) => `${i.key}:${i.done}`),
    [
      "connect_ai_account:false",
      "photo_and_title:false",
      "connect_mailbox_and_calendar:false",
      "meet_assistant:false",
      "open_first_project:false",
      "import:false",
      "invite_someone:false",
    ],
  );
  assert.equal(r.items[0].title, "Connect an AI account");
  ai(h, [{ scope: "shared" }], [{ status: "active" }, { status: "invited" }]);
  r = await h.call("home.checklist", {}, alice);
  assert.equal(r.items[0].done, true, "a key the Space shares counts");
  assert.equal(r.items.at(-1).done, false, "an invited person is not yet a second person");
  ai(h, [{ scope: "mine" }], [{ status: "active" }, { status: "active" }]);
  r = await h.call("home.checklist", {}, alice);
  assert.equal(r.items[0].done && r.items.at(-1).done, true);
});

test("checklist: a Personal Space has nobody to invite, so the step is not there", async () => {
  const h = harness();
  h.callee("spaces.onboarding.get", () => steps([]));
  ai(h, [], [{ status: "active" }]);
  h.callee("spaces.matrix", () => ({ kind: "personal" }));
  const keys = async () => (await h.call("home.checklist", {}, alice)).items.map((i: { key: string }) => i.key);
  assert.equal((await keys()).includes("invite_someone"), false);
  h.callee("spaces.matrix", () => ({ kind: "team" }));
  assert.equal((await keys()).includes("invite_someone"), true, "a company still has it");
});

test("checklist: meeting the Assistant and a first project tick by themselves once they have happened", async () => {
  const h = harness();
  ai(h, [], []);
  h.callee("spaces.onboarding.get", () => steps([]));
  h.callee("agents.list", () => ({ agents: [{ agentId: "agt_mine", ownerId: "usr_a", kind: "assistant" }] }));
  let talked: { lastMessageAt?: number; agents: { agentId: string }[] }[] = [{ agents: [{ agentId: "agt_mine" }] }, { lastMessageAt: 5, agents: [{ agentId: "agt_other" }] }];
  let projects: unknown[] = [];
  h.callee("threads.list", () => ({ threads: talked }));
  h.callee("projects.list", () => ({ projects }));
  const done = async () => {
    const r = await h.call("home.checklist", {}, alice);
    return r.items.filter((i: { key: string; done: boolean }) => i.done).map((i: { key: string }) => i.key);
  };
  assert.deepEqual(await done(), [], "an empty chat and somebody else's agent do not count");
  talked = [{ lastMessageAt: 7, agents: [{ agentId: "agt_mine" }] }];
  projects = [{ projectId: "prj_1" }];
  assert.deepEqual(await done(), ["meet_assistant", "open_first_project"]);
});

test("checklist: the five steps in the spec's order, visible until all are done or it is dismissed", async () => {
  const h = harness();
  ai(h, [], []);
  h.callee("spaces.onboarding.get", () => steps(["photo_title", "meet_assistant"]));
  const r = await h.call("home.checklist", {}, alice);
  assert.equal(r.visible, true);
  assert.deepEqual(
    r.items
      .filter((i: { key: string }) => i.key !== "connect_ai_account" && i.key !== "invite_someone")
      .map((i: { key: string; done: boolean }) => `${i.key}:${i.done}`),
    [
      "photo_and_title:true",
      "connect_mailbox_and_calendar:false",
      "meet_assistant:true",
      "open_first_project:false",
      "import:false",
    ],
  );
  ai(h, [{ scope: "mine" }], [{ status: "active" }, { status: "active" }]);
  h.callee("spaces.onboarding.get", () =>
    steps(["photo_title", "connect_mailbox", "meet_assistant", "first_project", "import"]),
  );
  assert.equal((await h.call("home.checklist", {}, alice)).visible, false, "all done: hidden");
  h.callee("spaces.onboarding.get", () => steps([], true));
  assert.equal((await h.call("home.checklist", {}, alice)).visible, false, "dismissed: hidden");
});

test("dismiss: hides it once and says why; dismissing a hidden checklist says nothing", async () => {
  const h = harness();
  const dismissed: unknown[] = [];
  h.callee("spaces.onboarding.dismiss", (i) => {
    dismissed.push(i);
    return { ok: true };
  });
  ai(h, [], []);
  h.callee("spaces.onboarding.get", () => steps(["import"]));
  assert.deepEqual(await h.call("home.dismiss_checklist", {}, alice), { ok: true });
  assert.equal(dismissed.length, 1);
  assert.deepEqual(h.allEvents.at(-1)!.payload, { person: alice.id, reason: "dismissed" });
  assert.equal(h.allEvents.at(-1)!.name, "checklist.dismissed");

  ai(h, [{ scope: "mine" }], [{ status: "active" }, { status: "active" }]);
  h.callee("spaces.onboarding.get", () =>
    steps(["photo_title", "connect_mailbox", "meet_assistant", "first_project", "import"]),
  );
  await h.call("home.dismiss_checklist", {}, alice);
  assert.equal(h.allEvents.at(-1)!.payload.reason, "done", "finishing all five is a different reason from dismissing");

  const n = h.allEvents.length;
  h.callee("spaces.onboarding.get", () => steps([], true));
  assert.deepEqual(await h.call("home.dismiss_checklist", {}, alice), { ok: true });
  assert.equal(h.allEvents.length, n);
  assert.equal(dismissed.length, 2);
});

test("NOW sits where the tests say it does", () => {
  assert.ok(NOW > MIDNIGHT + 8 * HOUR && NOW < MIDNIGHT + 9 * HOUR);
});

test("checklist: a Space with no license says so first, to the owner and admins only, and stops saying it once it has one", async () => {
  const h = harness();
  h.callee("spaces.onboarding.get", () => steps([]));
  ai(h, [], [{ status: "active" }]);
  let state = "none";
  // whoami answers with role names and permissions, not role ids (host, identity.whoami)
  let who: { roles: string[]; permissions?: string[] } = { roles: ["Owner"] };
  h.callee("license.status", () => ({ state }));
  h.callee("identity.whoami", () => who);
  h.callee("members.list", () => ({ people: [{ id: "usr_o", name: "Olivia Owner", status: "active", roles: ["rol_owner"] }] }));
  const items = async () => ((await h.call("home.checklist", {}, alice)) as { items: { key: string; title: string }[] }).items;
  const keys = async () => (await items()).map((i) => i.key);
  assert.deepEqual((await keys()).slice(0, 2), ["enter_license", "connect_ai_account"]);
  who = { roles: ["Admin"] };
  assert.equal((await keys())[0], "enter_license");
  who = { roles: ["Builder"], permissions: ["server.update"] };
  assert.equal((await keys())[0], "enter_license", "the permission decides, whatever the role is called");
  who = { roles: ["Member"], permissions: [] };
  assert.ok(!(await keys()).includes("enter_license"), "a member cannot enter a code, so is not asked");
  assert.deepEqual((await items())[0], { key: "license_other", title: "Olivia Owner can enter the license code. No agent works without one.", done: false, ask: "usr_o", askName: "Olivia Owner" }, "a member reads who can, and can ask them");
  who = { roles: ["Owner"] };
  state = "lapsed";
  assert.equal((await keys())[0], "enter_license");
  for (const fine of ["active", "grace", "dev"]) {
    state = fine;
    assert.ok(!(await keys()).includes("enter_license"), fine);
  }
  // the 14 extra days: whoever can renew reads that they are running, in the license's own words
  state = "grace";
  const running = "License ended on 1 December. Agents keep working for 6 more days.";
  h.callee("license.status", () => ({ state, customer: "Fresh Co", notice: running }));
  assert.deepEqual((await items()).find((i) => i.key === "license_grace"), { key: "license_grace", title: running, done: false });
  who = { roles: ["Member"], permissions: [] };
  assert.ok(!(await keys()).includes("license_grace"), "a member has nothing to renew");
  who = { roles: ["Owner"] };
  // the 30 days of a company that came from 1.x (no license of its own): one short line with the day
  const came = "This Space came from Vyre 1. Everything keeps working until 22 January 2027. Enter your license code in Settings, under General, before then to keep agents and automations running.";
  h.callee("license.status", () => ({ state, notice: came }));
  assert.equal((await items()).find((i) => i.key === "license_grace")?.title, "Enter your license code by 22 January 2027");
  h.callee("license.status", () => ({ state }));
  // somebody who hid the checklist still reads it, alone, until the code is in
  h.callee("spaces.onboarding.get", () => steps([], true));
  state = "none";
  const hidden = (await h.call("home.checklist", {}, alice)) as { visible: boolean; items: { key: string }[] };
  assert.deepEqual([hidden.visible, hidden.items.map((i) => i.key)], [true, ["enter_license"]]);
  state = "active";
  assert.equal(((await h.call("home.checklist", {}, alice)) as { visible: boolean }).visible, false);
});
