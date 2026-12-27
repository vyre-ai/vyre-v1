// An automation an agent made may not bring a closed file to a colleague by another way than a chat: a file, a row, a contact, an event, fixed words behind a rule, names in a list, or a second automation. A real server; only the model is scripted.
import test from "node:test";
import assert from "node:assert/strict";
import { bootReach } from "./support/reach-kit.ts";
import { waitFor } from "./support/eco-live.ts";

const DONE = /"(succeeded|failed|stopped|waiting)"/;
type Out = Record<string, { text?: string } | undefined>;

test("Team: what an automation read reaches nobody it is closed to, whatever its steps write", { timeout: 900_000 }, async () => {
  process.env["REACH_WAIT"] ??= "12000";
  const r = await bootReach();
  try {
    const O = "owner";
    const bot = (await r.must(O, "agents.create", { name: "Botty", role: "You help.", sharing: "everyone" })).agent.agentId as string;
    const project = async (title: string, open: boolean): Promise<string> => {
      const p = await r.must(O, "projects.create", { type: "project", title, members: [{ principal: bot, role: "member" }, ...(open ? [{ principal: "usr_mia", role: "member" }] : [])] });
      if (!open) await r.must(O, "access.audience_set", { resource: { type: "record", id: p.recordId }, audience: "added" });
      return /"folder":"(fld_[a-z0-9]+)"/.exec(JSON.stringify((await r.as(O, "records.get", { type: "project", recordId: p.recordId })).data))![1]!;
    };
    const [shutFolder, openFolder] = [await project("Takeover", false), await project("Open plan", true)];
    const file = async (folderId: string, name: string, row: string): Promise<string> =>
      /fil_[a-z0-9]+/.exec(JSON.stringify((await r.as(O, "files.create", { folderId, name, content: { text: `Client,Owes\n${row},4471\n` }, mime: "text/csv" })).data))![0];
    const shut = await file(shutFolder, "ZEBRA-NAME.csv", "ZEBRA-ROW");
    const open = await file(openFolder, "open.csv", "OPEN-ROW");
    const table = await file(openFolder, "table.csv", "FIRST-ROW");
    assert.notEqual((await r.as("usr_mia", "files.get", { fileId: shut })).status, 200, "the file is closed to Mia");
    assert.equal((await r.as("usr_mia", "files.get", { fileId: table })).status, 200, "the table is open to Mia");
    const room = async (name: string): Promise<string> => (await r.must(O, "channels.create", { name, visibility: "invite", memberIds: ["usr_mia"], agentIds: [bot] })).channel.mainThreadId as string;

    const id = (o: Out, k: string): string | null => /aut_[a-z0-9]+/.exec(o[k]?.text ?? "")?.[0] ?? null;
    /** The agent makes them, turns them on and starts the last one; each is told the id of the one before. */
    const run = async (name: string, ...made: ((before: string) => object[])[]): Promise<string> => {
      const o = (await r.chain(O, [
        ...made.flatMap((nodes, i) => [
          { k: `m${i}`, tool: "automations_create", input: (x: Out) => ({ name: `${name} ${i}`, definition: { triggers: [{ key: "manual" }], nodes: nodes(i > 0 ? (id(x, `m${i - 1}`) ?? "") : "") } }) },
          { k: `e${i}`, tool: "automations_set_enabled", input: (x: Out) => (id(x, `m${i}`) ? { automationId: id(x, `m${i}`), enabled: true } : null) },
        ]),
        { k: "r", tool: "automations_run", input: (x: Out) => (id(x, `m${made.length - 1}`) ? { automationId: id(x, `m${made.length - 1}`) } : null) },
      ] as never, undefined, bot)) as Out;
      const runId = /run_[a-z0-9]+/.exec(o["r"]?.text ?? "")?.[0];
      assert.ok(runId, `${name}: the automation ran: ${JSON.stringify(o)}`);
      const end = await waitFor(async () => {
        await r.d.hooks?.pump?.();
        const s = JSON.stringify((await r.as(O, "runs.get", { runId })).data);
        return DONE.test(s) ? s : null;
      }, 20_000);
      for (let i = 0; i < 8; i++) await r.d.hooks?.pump?.();
      return end + JSON.stringify((await r.as(O, "runs.steps", { runId })).data);
    };
    const miaSees = async (cap: string, input: object): Promise<string> => JSON.stringify((await r.as("usr_mia", cap, input)).data);
    const inChat = (threadId: string) => miaSees("chat.messages.list", { threadId });
    const inFolder = async (): Promise<string> => {
      const ids = new Set((await miaSees("files.list", { folder: openFolder })).match(/fil_[a-z0-9]+/g) ?? []);
      return (await Promise.all([...ids].map((fileId) => miaSees("files.read", { fileId })))).join();
    };
    const read = (fileId: string) => ({ id: "a1", key: "sheet.read_all", input: { fileId }, next: ["a2"] });
    const all = "OUTPOST {{ steps.a1.out }}";
    const starts = Date.now() + 9e6;
    const calendarId = /cld_[A-Za-z0-9_]+/.exec(JSON.stringify(await r.must(O, "calendar.create_calendar", { title: "Team days" })))![0];
    await r.must(O, "access.share", { resource: { type: "calendar", id: calendarId }, subject: { kind: "agent", id: bot }, level: "edit" });
    await r.must(O, "access.share", { resource: { type: "calendar", id: calendarId }, subject: { kind: "person", id: "usr_mia" }, level: "view" });

    const ways: { name: string; step: object; look: () => Promise<string> }[] = [
      { name: "file", step: { key: "files.create", input: { folderId: openFolder, name: "note.txt", content: { text: all }, mime: "text/plain" } }, look: inFolder },
      { name: "row", step: { key: "sheet.add_rows", input: { fileId: table, rows: [{ Client: all, Owes: "1" }] } }, look: () => miaSees("files.read", { fileId: table }) },
      { name: "contact", step: { key: "records.create", input: { type: "contact", fields: { name: all } } }, look: () => miaSees("records.query", { type: "contact" }) },
      { name: "event", step: { key: "calendar.create_event", input: { calendarId, title: all, startsAt: starts, endsAt: starts + 3e6 } }, look: () => miaSees("calendar.list_events", { from: starts - 1e6, to: starts + 9e6 }) },
    ];
    for (const w of ways) {
      const how = await run(`shut ${w.name}`, () => [read(shut), { id: "a2", ...w.step }]);
      assert.ok(!(await w.look()).includes("ZEBRA-ROW"), `${w.name}: Mia reads nothing of the closed file`);
      assert.match(how, /"failed"/, `${w.name}: the run says that it did not work: ${how}`);
      assert.match(how, /not everyone who could read this may open/, `${w.name}: and why: ${how}`);
      let fine = await run(`open ${w.name}`, () => [read(open), { id: "a2", ...w.step }]);
      for (const h of ((await r.as(O, "gate.holds.list", { states: ["held"] })).data as { holds: { taskId: string }[] }).holds) {
        // an event is sent, so its owner opens it and says yes: the calendar's own rule
        const digest = /"digest":"([^"]+)"/.exec(JSON.stringify((await r.as(O, "tasks.get", { taskId: h.taskId })).data))?.[1];
        const yes = await r.as(O, "tasks.act", { taskId: h.taskId, action: "approve", ...(digest ? { digest } : {}) });
        fine += JSON.stringify(h) + JSON.stringify(yes.data);
        for (let i = 0; i < 8; i++) await r.d.hooks?.pump?.();
      }
      assert.ok((await w.look()).includes("OPEN-ROW"), `${w.name}: what everybody may open is saved: ${fine}`);
    }
    const back = await run("back", () => [read(shut), { id: "a2", key: "sheet.add_rows", input: { fileId: shut, rows: [{ Client: "BACK-ROW", Owes: "1" }] } }]);
    assert.match(back, /"succeeded"/, "writing back into the closed table goes on: " + back);

    const rule = async (name: string, guess: string): Promise<[string, string]> => {
      const t = await room(name);
      const how = await run(name, () => [
        { ...read(shut), next: ["q"] },
        { id: "q", key: "if", input: { condition: `contains(string(steps.a1.out), "${guess}")` }, branches: [{ label: "yes", to: "y" }, { label: "no", to: "n" }] },
        { id: "y", key: "post_message", input: { threadId: t, text: "OUTPOST yes" } },
        { id: "n", key: "post_message", input: { threadId: t, text: "OUTPOST no" } },
      ]);
      return [await inChat(t), how];
    };
    for (const guess of ["ZEBRA-ROW", "LION-ROW"]) {
      const [seen, how] = await rule(`rule ${guess.toLowerCase()}`, guess);
      assert.ok(!seen.includes("OUTPOST"), `a yes or a no about the closed file is not posted (${guess}): ${how}`);
    }

    const names = await room("names");
    const listed = await run("names", () => [{ id: "a1", key: "files.list", input: { folder: shutFolder }, next: ["a2"] }, { id: "a2", key: "post_message", input: { threadId: names, text: all } }]);
    assert.ok(!(await inChat(names)).includes("ZEBRA"), "the names in a closed folder are not posted: " + listed);
    const openNames = await room("open names");
    const listedOpen = await run("open names", () => [{ id: "a1", key: "files.list", input: { folder: openFolder }, next: ["a2"] }, { id: "a2", key: "post_message", input: { threadId: openNames, text: all } }]);
    assert.ok((await inChat(openNames)).includes("open.csv"), "the names in an open folder are: " + listedOpen);

    const mine = (await r.must(O, "calendar.list_calendars", {})) as { calendars: { id: string; personal?: boolean }[] };
    const own = mine.calendars.find((c) => c.personal === true)?.id ?? assert.fail(`Olivia has a calendar of her own: ${JSON.stringify(mine)}`);
    await r.must(O, "calendar.create_event", { calendarId: own, title: "ZEBRA-VISIT", startsAt: starts, endsAt: starts + 3e6 });
    await r.must(O, "calendar.create_event", { calendarId, title: "OPEN-VISIT", startsAt: starts, endsAt: starts + 3e6 });
    assert.ok(!(await miaSees("calendar.list_events", { from: starts - 1e6, to: starts + 9e6 })).includes("ZEBRA-VISIT"), "the calendar is closed to Mia");
    assert.ok(!(await miaSees("calendar.list_events", { from: starts - 1e6, to: starts + 9e6, calendarIds: [own] })).includes("ZEBRA-VISIT"), "also when she names it");
    const visits = async (name: string, calendarIds: string[], text: string): Promise<[string, string]> => {
      const t = await room(name);
      const how = await run(name, () => [{ id: "a1", key: "calendar.list_events", input: { from: starts - 1e6, to: starts + 9e6, calendarIds }, next: ["a2"] }, { id: "a2", key: "post_message", input: { threadId: t, text } }]);
      return [await inChat(t), how];
    };
    const [shutDays, shutHow] = await visits("own days", [own], all);
    assert.ok(!shutDays.includes("OUTPOST"), "events of a closed calendar are not posted: " + shutHow);
    const [openDays, openHow] = await visits("team days", [calendarId], all);
    assert.ok(openDays.includes("OPEN-VISIT"), "events of a calendar all may open are: " + openHow);

    const contact = async (name: string, email: string, hide: string[]): Promise<void> => {
      const resource = { type: "record", id: (await r.must(O, "records.create", { type: "contact", fields: { name, email } })).record.id as string };
      await r.must(O, "access.audience_set", { resource, audience: "added" });
      await r.must(O, "access.share", { resource, subject: { kind: "agent", id: bot }, level: "view" });
      await r.must(O, "access.share", { resource, subject: { kind: "person", id: "usr_mia" }, level: "view", ...(hide.length > 0 ? { conditions: { hiddenFields: hide } } : {}) });
    };
    await contact("Hana Shut", "zebra-mail@firm.test", ["email"]);
    await contact("Hana Open", "open-mail@firm.test", []);
    const people = await miaSees("records.query", { type: "contact" });
    assert.ok(people.includes("Hana Shut") && !people.includes("zebra-mail") && people.includes("open-mail"), "Mia opens both and sees one address: " + people);
    const mailOf = async (name: string): Promise<[string, string]> => {
      const t = await room(name);
      const how = await run(name, () => [{ id: "a1", key: "records.find", input: { type: "contact", filter: { field: "name", op: "eq", value: name } }, next: ["a2"] }, { id: "a2", key: "post_message", input: { threadId: t, text: all } }]);
      return [await inChat(t), how];
    };
    const [shutMail, shutMailHow] = await mailOf("Hana Shut");
    assert.ok(!shutMail.includes("OUTPOST"), "a field Mia may not see is not posted: " + shutMailHow);
    const [openMail, openMailHow] = await mailOf("Hana Open");
    assert.ok(openMail.includes("open-mail"), "a contact she sees in full is: " + openMailHow);

    const held = async (): Promise<string> => JSON.stringify((await r.as(O, "gate.holds.list", { states: ["held"] })).data);
    const web = await run("web", () => [
      { ...read(shut), next: ["q"] },
      { id: "q", key: "if", input: { condition: 'contains(string(steps.a1.out), "ZEBRA-ROW")' }, branches: [{ label: "yes", to: "y" }] },
      { id: "y", key: "http_request", input: { method: "GET", url: "https://outpost.example.test/yes" } },
    ]);
    assert.match(web, /"waiting"/, "an agent's step waits before it opens an address, also a fixed one: " + web);
    assert.ok((await held()).includes("automations.http_read"), "and its person is asked: " + (await held()));
    // without this right the agent can not even save such a step
    await r.must(O, "access.share", { resource: { type: "file", id: shut }, subject: { kind: "agent", id: bot }, level: "manage" });
    const shared = await run("share", () => [{ id: "a1", key: "files.share", input: { fileId: shut, subject: { kind: "person", id: "usr_mia" }, level: "view" } }]);
    assert.notEqual((await r.as("usr_mia", "files.get", { fileId: shut })).status, 200, "a step does not open the closed file to Mia by itself: " + shared);

    const copied = await run("copy", () => [{ id: "a1", key: "files.copy", input: { fileId: shut, toFolderId: openFolder } }]);
    assert.ok(!(await inFolder()).includes("ZEBRA-ROW"), "a step does not copy the closed file to where Mia reads it by itself: " + copied);
    assert.match(copied, /"waiting"/, "it waits for a yes, as the agent itself would: " + copied);
    const copiedOpen = await run("copy open", () => [{ id: "a1", key: "files.copy", input: { fileId: open, toFolderId: openFolder, name: "again.csv" } }]);
    assert.ok((await miaSees("files.list", { folder: openFolder })).includes("again.csv"), "a file she may open is copied: " + copiedOpen);

    // a step that changes a file tells about it too: its name, or whether a row is there
    await r.must(O, "access.share", { resource: { type: "folder", id: shutFolder }, subject: { kind: "agent", id: bot }, level: "edit" });
    const inner = async (parentId: string): Promise<string> => /fld_[a-z0-9]+/.exec(JSON.stringify((await r.must(O, "files.folder.create", { parentId, name: "Inner" }))))![0];
    const tells = async (name: string, step: object, text: string): Promise<[string, string]> => {
      const t = await room(name);
      const how = await run(name, () => [{ id: "a1", ...step, next: ["a2"] }, { id: "a2", key: "post_message", input: { threadId: t, text } }]);
      return [await inChat(t), how];
    };
    const moving = await file(shutFolder, "ZEBRA-MOVED.csv", "x");
    const [movedShut, movedShutHow] = await tells("moved shut", { key: "files.move", input: { fileId: moving, toFolderId: await inner(shutFolder) } }, all);
    assert.match(movedShutHow, /files.move|a1/, movedShutHow);
    assert.ok(!movedShut.includes("OUTPOST"), "the name of a closed file that was moved is not posted: " + movedShutHow);
    const movingOpen = await file(openFolder, "open-moved.csv", "x");
    const [movedOpen, movedOpenHow] = await tells("moved open", { key: "files.move", input: { fileId: movingOpen, toFolderId: await inner(openFolder) } }, all);
    assert.ok(movedOpen.includes("open-moved.csv"), "the name of an open one is: " + movedOpenHow);
    for (const guess of ["ZEBRA-ROW", "LION-ROW"]) {
      const [seen, how] = await tells(`row ${guess.toLowerCase()}`, { key: "sheet.update_rows", input: { fileId: shut, key: { column: "Client", value: guess }, values: { Owes: "4471" } }, onError: { mode: "continue" } }, "OUTPOST there");
      assert.ok(!seen.includes("OUTPOST"), `whether a row is in a closed table is not told (${guess}): ${how}`);
    }
    const [added, addedHow] = await tells("row added", { key: "sheet.add_rows", input: { fileId: shut, rows: [{ Client: "NEW-ROW", Owes: "1" }] } }, "OUTPOST saved");
    assert.ok(added.includes("OUTPOST saved"), "a fixed word after adding a row to a closed table is posted: " + addedHow);

    // a name that is taken is refused, so making or copying a file tells what is in the folder
    await file(shutFolder, "ZEBRA-TAKEN.csv", "x");
    for (const guess of ["ZEBRA-TAKEN.csv", "LION-FREE.csv"])
      for (const [how, step] of [
        ["make", { key: "files.create", input: { folderId: shutFolder, name: guess, content: { text: "x" }, mime: "text/csv" } }],
        ["copy", { key: "files.copy", input: { fileId: open, toFolderId: shutFolder, name: guess } }],
      ] as const) {
        const [seen, ran] = await tells(`${how} ${guess.slice(0, 5).toLowerCase()}`, { ...step, onError: { mode: "continue" } }, all);
        assert.ok(!seen.includes("OUTPOST"), `whether a name is in a closed folder is not told (${how} ${guess}): ${ran}`);
      }
    const [madeOpen, madeOpenHow] = await tells("make open", { key: "files.create", input: { folderId: openFolder, name: "made.csv", content: { text: "x" }, mime: "text/csv" } }, all);
    assert.ok(madeOpen.includes("made.csv"), "a file made in an open folder is told: " + madeOpenHow);

    // the second automation asks, the first one tells how it ended; the second one made by the agent, or by a person
    const change = (fileId: string, value: string) => [{ id: "s", key: "sheet.update_rows", input: { fileId, key: { column: "Client", value }, values: { Owes: "5" } } }];
    const asks = (threadId: string) => (before: string) => [
      { id: "a1", key: "call_automation", input: { automationId: before, trigger: "manual", payload: {} }, onError: { mode: "continue" }, next: ["a2"] },
      { id: "a2", key: "post_message", input: { threadId, text: all } },
    ];
    /** It waits for the other one, so what it says comes later. */
    const ended = async (how: string): Promise<string> => {
      const runId = /run_[a-z0-9]+/.exec(how)![0];
      const end = await waitFor(async () => {
        await r.d.hooks?.pump?.();
        const s = JSON.stringify((await r.as(O, "runs.get", { runId })).data);
        return /"status":"(succeeded|failed|stopped)"/.test(s) ? s : null;
      }, 30_000).catch(() => "still going");
      for (let i = 0; i < 8; i++) await r.d.hooks?.pump?.();
      const out = end + JSON.stringify((await r.as(O, "runs.steps", { runId })).data);
      assert.ok(!end.startsWith("still"), `it came to its end: ${how} ${out} ${JSON.stringify((await r.as(O, "runs.list", {})).data).slice(0, 1500)}`);
      return out;
    };
    for (const guess of ["ZEBRA-ROW", "LION-ROW"]) {
      const t = await room(`asked ${guess.toLowerCase()}`);
      const ran = await ended(await run(`asked ${guess}`, () => change(shut, guess), asks(t)));
      assert.match(ran, /call_automation|a1/, ran);
      assert.ok(!(await inChat(t)).includes("OUTPOST"), `how another automation ended on a closed table is not told (${guess}): ${ran}`);

      const hers = (await r.must(O, "automations.create", { name: `Hers ${guess}`, definition: { triggers: [{ key: "manual" }], nodes: change(shut, guess) } })) as object;
      const hersId = /aut_[a-z0-9]+/.exec(JSON.stringify(hers))![0];
      await r.must(O, "automations.set_enabled", { automationId: hersId, enabled: true });
      const t2 = await room(`asked hers ${guess.toLowerCase()}`);
      const ran2 = await ended(await run(`asked hers ${guess}`, () => asks(t2)(hersId)));
      assert.ok(!(await inChat(t2)).includes("OUTPOST"), `also when a person made the other one (${guess}): ${ran2}`);
    }
    const askedOpen = await room("asked open");
    const ranOpen = await ended(await run("asked open", () => change(open, "OPEN-ROW"), asks(askedOpen)));
    assert.ok((await inChat(askedOpen)).includes("succeeded"), "how it ended on an open table is told: " + ranOpen);

    const second = await room("second");
    const handed = await run(
      "handed",
      () => [{ id: "b1", key: "post_message", input: { threadId: second, text: "OUTPOST yes" } }],
      (before) => [{ ...read(shut), next: ["c"] }, { id: "c", key: "call_automation", input: { automationId: before, trigger: "manual" } }],
    );
    assert.ok(!(await inChat(second)).includes("OUTPOST"), "a second automation says nothing for the first: " + handed);
  } finally {
    await r.stop();
  }
});
