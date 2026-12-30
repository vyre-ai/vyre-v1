// The routine panel (owner report, rc.16): who set it through the shared credit resolver, the schedule in plain words in the viewer's time zone (the raw cron only in Details), ids in its
// instructions as names, and one Next line under the title.
import test from "node:test";
import assert from "node:assert/strict";
import { CUSTOM_SCHEDULE, cronWords, idName, idParts, nextLine, routineNote, shortSchedule } from "./model.ts";
import type { Routine } from "./model.ts";
import { routineBody } from "./actions.ts";
import { creditLine } from "../../../shell/session/private-agents.ts";

const PKT = { offsetMin: 300 };

test("a cron in plain words, in the viewer's time zone", () => {
  assert.equal(cronWords("* * * * *"), "Every minute");
  assert.equal(cronWords("*/1 * * * *"), "Every minute");
  assert.equal(cronWords("*/15 * * * *"), "Every 15 minutes");
  assert.equal(cronWords("30 * * * *"), "Every hour at :30");
  assert.equal(cronWords("0 * * * *", { offsetMin: 330 }), "Every hour at :30", "a half-hour zone moves the minute");
  assert.equal(cronWords("0 4 * * 1-5", PKT), "Weekdays at 09:00", "04:00 UTC is 09:00 in Karachi");
  assert.equal(cronWords("0 22 * * 5", PKT), "Every Saturday at 03:00", "past midnight the day moves too");
  assert.equal(
    cronWords("0 21 * * 0-4", PKT),
    "Weekdays at 02:00",
    "Sunday to Thursday evening in UTC is the working week in Karachi",
  );
  assert.equal(cronWords("0 8 * * 1,3,5"), "Mon, Wed and Fri at 08:00");
  assert.equal(cronWords("0 8 * * 0,6"), "Weekends at 08:00");
  assert.equal(cronWords("0 8 * * 7"), "Every Sunday at 08:00", "7 is Sunday too");
  assert.equal(cronWords("0 3 15 * *", PKT), "On day 15 of each month at 08:00");
  for (const odd of ["0 8 * 1 *", "0 22 15 * *", "5-10 8 * * *", "nonsense"])
    assert.equal(cronWords(odd, PKT), CUSTOM_SCHEDULE, `${odd}: never the raw cron`);
  assert.equal(shortSchedule("0 4 * * 1-5", PKT), "weekdays 9:00");
  assert.equal(shortSchedule("* * * * *"), "every minute");
});

test("one Next line under the title: today and tomorrow in lower case, paused and watchers say so", () => {
  const now = Date.UTC(2026, 10, 3, 4, 0);
  const c = { now, offsetMin: 300 };
  const r = (o: Partial<Routine>): Routine => ({
    routineId: "rtn_1",
    agentId: "agt_1",
    title: "Hi",
    cron: "* * * * *",
    prompt: "Post Hi.",
    enabled: true,
    ownerId: "usr_me",
    ...o,
  });
  assert.equal(nextLine(r({ nextRunAt: Date.UTC(2026, 10, 3, 4, 12) }), c), "Next: today 09:12");
  assert.equal(nextLine(r({ nextRunAt: Date.UTC(2026, 10, 4, 3, 0) }), c), "Next: tomorrow 08:00");
  assert.equal(nextLine(r({ enabled: false }), c), "Paused. Turn it on to schedule the next run.");
  assert.equal(nextLine(r({ kind: "watch", cron: undefined }), c), "Runs on every new message in the channel");
  assert.equal(nextLine(r({ kind: "watch", cron: undefined, watch: { on: "mail", mailboxId: "mbx_1" } }), c), "Runs when mail arrives");
  assert.equal(nextLine(r({ kind: "watch", cron: undefined, watch: { on: "health" } }), c), "Runs when a server check fails");
  assert.equal(nextLine(r({}), c), "No run is scheduled");
});

test("who set a routine: the one credit resolver for every set by, created by and made by line", () => {
  // invented people; the reader's own directory names their own Assistant "Assistant", and someone else's by its person (the server's one name, lib/words/agent-name)
  const names: Record<string, string> = {
    usr_noor: "Noor Haddad",
    usr_maya: "Maya Chen",
    agt_asst: "Assistant",
    agt_intake: "Intake",
    agt_cli: "Ruby (Codex)",
  };
  const nameOf = (id: string): string => names[id] ?? "Someone";
  const ownerOf = (id: string): string | undefined => (id === "agt_asst" || id === "agt_cli" ? "usr_noor" : undefined);
  const asst = { kind: "agent", id: "agt_asst" };
  assert.equal(
    creditLine(asst, { me: "usr_noor", nameOf, ownerOf, for: "usr_noor" }),
    "You, through Assistant",
    "to its owner",
  );
  assert.equal(
    creditLine(asst, { me: "usr_maya", nameOf, ownerOf, for: "usr_noor" }),
    "Noor Haddad (Agent)",
    "an agent of Noor's the directory names as itself is credited to Noor",
  );
  assert.equal(
    creditLine(asst, { me: "usr_maya", nameOf, ownerOf }),
    "Noor Haddad (Agent)",
    "the agent's person from the directory when the line does not say",
  );
  // as Maya's directory really names Noor's Assistant: by its one name, never "Noor Haddad (Agent)" (lead, 12 Nov)
  const mayas = (id: string): string => (id === "agt_asst" ? "Noor’s Assistant" : nameOf(id));
  assert.equal(creditLine(asst, { me: "usr_maya", nameOf: mayas, ownerOf, for: "usr_noor" }), "Noor’s Assistant");
  assert.equal(
    creditLine(
      { kind: "agent", id: "agt_cli" },
      { me: "usr_maya", nameOf: (id) => (id === "agt_cli" ? "Noor Haddad (Agent)" : nameOf(id)), ownerOf },
    ),
    "Noor Haddad (Agent)",
    "an outside agent keeps its person's credit",
  );
  assert.equal(creditLine({ kind: "person", id: "usr_noor" }, { me: "usr_noor", nameOf }), "You");
  assert.equal(creditLine({ kind: "person", id: "usr_noor" }, { me: "usr_maya", nameOf }), "Noor Haddad");
  assert.equal(
    creditLine({ kind: "agent", id: "agt_intake" }, { me: "usr_maya", nameOf, ownerOf }),
    "Intake",
    "a shared agent goes by its name",
  );
});

test("ids in a routine's instructions are names that link", () => {
  const parts = idParts("Post Hi in thr_01a19f69187a46d0 and #intake chn_abc123def every morning");
  assert.deepEqual(
    parts.map((p) => ("id" in p ? `[${p.kind}:${p.id}]` : p.text)),
    ["Post Hi in ", "[thread:thr_01a19f69187a46d0]", " and #intake ", "[channel:chn_abc123def]", " every morning"],
  );
  assert.equal(idName({ id: "thr_01a19f69187a46d0", kind: "thread" }, "thr_01a19f69187a46d0", null), "this chat");
  assert.equal(
    idName({ id: "thr_x00000", kind: "thread" }, "thr_here", { kind: "chat", title: "Rivera intake" }),
    "Rivera intake",
  );
  assert.equal(
    idName({ id: "thr_x00000", kind: "thread" }, "thr_here", { kind: "channel", title: "intake" }),
    "#intake",
  );
  assert.equal(idName({ id: "chn_abc123def", kind: "channel" }, "thr_here", { name: "intake" }), "#intake");
  assert.equal(idName({ id: "thr_gone00", kind: "thread" }, "thr_here", null), "a chat", "never the id");
});

test("Last run says how the last run went once its agent's turn ended", async () => {
  const { lastRunLine } = await import("./model.ts");
  const now = Date.UTC(2026, 10, 3, 4, 0);
  const c = { now, offsetMin: 0 };
  const r = (status?: string): Routine =>
    ({
      routineId: "rtn_1",
      agentId: "agt_1",
      title: "Hi",
      cron: "* * * * *",
      prompt: "p",
      enabled: true,
      ownerId: "usr_me",
      lastRunAt: now - 2 * 60_000,
      ...(status ? { lastRun: { runId: "run_1", status } } : {}),
    }) as Routine;
  assert.equal(lastRunLine(r("succeeded"), c), "Done 2 min ago");
  assert.equal(lastRunLine(r("failed"), c), "Failed 2 min ago");
  assert.equal(lastRunLine(r("stopped"), c), "Stopped 2 min ago");
  assert.equal(lastRunLine(r("running"), c), "Running, started 2 min ago");
  assert.equal(lastRunLine(r(), c), "2 min ago");
});

test("words only when exact: a step that does not divide the hour, or a day some months lack, is not put in words", () => {
  for (const odd of ["*/45 * * * *", "0 9 31 * *"]) assert.equal(cronWords(odd), CUSTOM_SCHEDULE, odd);
});

test("a routine at 9 in New York reads 9:00 there in winter and in summer, also for the run after the clocks change", () => {
  const was = process.env["TZ"];
  process.env["TZ"] = "America/New_York";
  try {
    const at = (now: number, nextRunAt: number): string =>
      routineNote(
        {
          routineId: "rtn_1",
          agentId: "agt_1",
          title: "Numbers",
          cron: "0 9 * * *",
          tz: "America/New_York",
          prompt: "p",
          enabled: true,
          ownerId: "usr_me",
          nextRunAt,
        } as Routine,
        { now, offsetMin: -new Date(now).getTimezoneOffset() },
      );
    assert.match(at(Date.UTC(2027, 0, 5, 12), Date.UTC(2027, 0, 5, 14)), /^every day 9:00 · next/);
    assert.match(at(Date.UTC(2027, 6, 5, 12), Date.UTC(2027, 6, 5, 13)), /^every day 9:00 · next/);
    const next = (now: number, nextRunAt: number): string =>
      nextLine(
        { cron: "0 9 * * *", tz: "America/New_York", enabled: true, nextRunAt } as Routine,
        { now, offsetMin: -new Date(now).getTimezoneOffset() },
      );
    assert.equal(next(Date.UTC(2027, 2, 13, 20), Date.UTC(2027, 2, 14, 13)), "Next: tomorrow 09:00", "the clocks go forward on 14 March");
    assert.equal(next(Date.UTC(2027, 10, 6, 20), Date.UTC(2027, 10, 7, 14)), "Next: tomorrow 09:00", "and back on 7 November");
  } finally {
    if (was === undefined) delete process.env["TZ"];
    else process.env["TZ"] = was;
  }
});

test("a viewer elsewhere sees the hour on their own clock, and switching a routine on or off keeps its zone", () => {
  const now = Date.UTC(2027, 0, 5, 12);
  const r = { cron: "0 9 * * *", tz: "America/New_York", enabled: true } as Routine;
  assert.equal(routineNote(r, { now, offsetMin: 300 }), "every day 19:00");
  assert.equal(routineNote({ cron: "0 4 * * *", enabled: true } as Routine, { now, offsetMin: 300 }), "every day 9:00", "from 1.0: on UTC");
  assert.deepEqual(routineBody(r), { cron: "0 9 * * *", tz: "America/New_York" });
});

test("a one-time alarm keeps its instant when it is saved again, and carries no schedule", () => {
  const r = { routineId: "r1", agentId: "a", title: "Call", prompt: "p", enabled: true, at: Date.UTC(2027, 0, 1, 9), cron: "", tz: "UTC" } as unknown as Parameters<typeof routineBody>[0];
  assert.deepEqual(routineBody(r), { at: Date.UTC(2027, 0, 1, 9), tz: "UTC" });
});
