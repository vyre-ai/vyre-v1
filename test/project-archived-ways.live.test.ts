// On a booted server: every way round to something in an archived project is refused, and the same call in an open project is a real change.
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import * as Y from "yjs";
import { ARCHIVED_LINE } from "../lib/archived-line.ts";
import { HANGS_ON } from "../host/src/daemon/project-above.ts";
import { spaceStorePath } from "../host/src/daemon/store.ts";
import { ok, okAs, world } from "./vault-turn-asker-kit.ts";

process.env["VYRE_DEV_LICENSE"] = "1"; // a project needs a licensed Space; a development build takes this

type Input = Record<string, unknown>;
/** The ids of one project and of the things made in it. */
type Made = Record<
  | "site"
  | "page"
  | "title"
  | "projectId"
  | "recordId"
  | "folderId"
  | "task"
  | "chat"
  | "message"
  | "fileId"
  | "stray"
  | "comment"
  | "mark"
  | "onRecord"
  | "goal",
  string
>;

test("nothing in an archived project changes by a way round: a comment, a mark, a goal, its record, a list, work kept while offline", async () => {
  const w = await world("dev_offline");
  const d = w.d;
  try {
    const agentId = String((await ok(d, "agents.create", { name: "Scribe", role: "Takes notes" })).agent.agentId);
    const person = { kind: "person", id: "usr_olivia" };
    const y = new Y.Doc();
    y.getText("body").insert(0, "typed here");
    const update = Buffer.from(Y.encodeStateAsUpdate(y)).toString("base64");
    const elsewhere = String(
      (await ok(d, "threads.start", { kind: "chat", agentIds: [agentId], title: "Elsewhere" })).thread.threadId,
    );
    const message = async (threadId: string): Promise<string> => {
      await ok(d, "chat.post", { threadId, body: "carry me" });
      const m = (await ok(d, "chat.messages.list", { threadId })).messages[0];
      return String(m.messageId ?? m.id);
    };
    const outside = await message(elsewhere);
    const other = String(
      (
        await ok(d, "projects.get", {
          projectId: String((await ok(d, "projects.create", { type: "project", title: "Other" })).projectId),
        })
      ).project.folderId,
    );
    const loose: string[] = [];
    for (let i = 0; i < 40; i++)
      loose.push(String((await ok(d, "tasks.create", { title: `Loose ${i}`, assigned: person })).task.id));
    const make = async (title: string): Promise<Made> => {
      const p = await ok(d, "projects.create", { type: "project", title });
      const [projectId, recordId] = [String(p.projectId), String(p.recordId)];
      const folderId = String((await ok(d, "projects.get", { projectId })).project.folderId);
      const task = String(
        (await ok(d, "tasks.create", { title: title + " task", recordId, assigned: person })).task.id,
      );
      const chat = String(
        (await ok(d, "threads.start", { kind: "chat", agentIds: [agentId], projectId, title: title + " chat" })).thread
          .threadId,
      );
      const file = async (name: string, folder: string) =>
        String(
          (
            await ok(d, "files.create", {
              folderId: folder,
              name,
              kind: "markdown",
              content: { text: "one two three" },
            })
          ).file.fileId,
        );
      const fileId = await file(title + " plan.md", folderId);
      const id = (x: Input, ...names: string[]): string => {
        const got = names.map((n) => x[n]).find((v) => typeof v === "string");
        assert.ok(got, "an id in " + JSON.stringify(x));
        return got as string;
      };
      const anchor = { kind: "range", from: 0, to: 3 };
      const comment = id(
        (await ok(d, "files.comments.add", { fileId, anchor, text: "look" })).comment,
        "commentId",
        "id",
      );
      const mark = id(
        (
          await ok(d, "files.marks.add", {
            target: { type: "file", id: fileId },
            kind: "highlight",
            shape: "span",
            text: "two",
            occurrence: 0,
          })
        ).mark,
        "markId",
        "id",
      );
      const onRecord = id(
        (await ok(d, "records.comments.add", { type: "project", recordId, text: "note" })).comment,
        "commentId",
        "id",
      );
      const finish = { kind: "number", line: "n", target: 10, source: { kind: "records", type: "contact" } };
      const goal = id(
        (
          await ok(d, "goals.create", {
            title: title + " goal",
            finish,
            deadline: 1999999999000,
            leadAgentId: agentId,
            projectId,
          })
        ).goal,
        "goalId",
        "id",
      );
      const site = id(
        (
          await ok(d, "sites.create", {
            name: title + " site",
            kind: "site",
            source: { folderId },
            idempotencyKey: title + " site",
          })
        ).site,
        "siteId",
      );
      // served straight from a folder of the project, with no source
      const served = id(
        (
          await ok(d, "sites.create", {
            name: title + " served",
            kind: "site",
            folderId,
            idempotencyKey: title + " served",
          })
        ).site,
        "siteId",
      );
      const page = id(
        await ok(d, "sites.artifact_publish", { title: title + " page", fileId, idempotencyKey: title + " page" }),
        "artifactId",
      );
      return {
        site,
        served,
        page,
        title,
        projectId,
        recordId,
        folderId,
        task,
        chat,
        message: await message(chat),
        fileId,
        stray: await file(title + ".md", other),
        comment,
        mark,
        onRecord,
        goal,
      };
    };
    const a = await make("Harbour");
    const b = await make("Lantern");
    const child = { key: "k", title: "planned child", assigned: person };
    const byHand = { kind: "number", line: "n", target: 10, source: { kind: "records", type: "contact" } };
    const ways = (p: Made): Array<[string, Input]> => [
      ["chat.share", { threadId: elsewhere, messageId: outside, toThreadId: p.chat }],
      ["records.update", { type: "project", recordId: p.recordId, patch: { title: "Renamed by record" } }],
      ["records.comments.add", { type: "project", recordId: p.recordId, text: "again" }],
      ["records.comments.edit", { commentId: p.onRecord, text: "edited" }],
      ["files.comments.resolve", { commentId: p.comment, resolved: true }],
      ["files.comments.delete", { commentId: p.comment }],
      ["files.marks.remove", { markId: p.mark }],
      ["files.move", { fileId: p.stray, toFolderId: p.folderId }],
      ["files.move", { fileId: p.fileId, toFolderId: other }],
      ["sync.doc.update", { doc: p.recordId, update }],
      ["goals.extend", { goalId: p.goal, deadline: 1999999999900 }],
      ["tasks.plan", { parent: { title: p.title + " elsewhere" }, children: [{ ...child, worker: "crew", projectId: p.projectId }] }],
      ["tasks.plan", { parent: { title: p.title + " filed", recordId: p.recordId }, children: [child] }],
      ["sites.update", { siteId: p.site, name: p.title + " renamed site" }],
      ["sites.update", { siteId: p.served, name: p.title + " renamed served" }],
      ["sites.artifact_publish", { title: p.title + " page", html: "<p>found by its title</p>" }],
      ["sites.artifact_publish", { title: p.title + " page", html: "<p>named</p>", artifactId: p.page }],
      [
        "goals.create",
        {
          title: "reports there",
          finish: byHand,
          deadline: 1999999999000,
          leadAgentId: agentId,
          sourceThreadId: p.chat,
        },
      ],
      ["tasks.still_answer", { taskIds: [...loose, p.task], answer: "keep" }],
    ];
    const allowed = (p: Made): Array<[string, Input]> => [
      ["chat.share", { threadId: p.chat, messageId: p.message, toThreadId: elsewhere }],
      ["files.copy", { fileId: p.fileId, toFolderId: other }],
      ["chat.post", { threadId: elsewhere, body: p.task }],
      ["goals.pause", { goalId: p.goal }],
      ["stars.toggle", { resource: { type: "project", id: p.projectId }, on: true }],
      ["follows.toggle", { resource: { type: "project", id: p.projectId }, on: false }],
    ];
    const answers = async (list: Array<[string, Input]>): Promise<string[]> => {
      const out: string[] = [];
      for (const [cap, input] of list)
        out.push(
          `${cap}: ${await okAs(d, "usr_olivia", cap, input).then(
            () => "yes",
            (e: unknown) =>
              /archived, so it can only be read/.test(String((e as Error).message))
                ? "archived"
                : String((e as Error).message).slice(0, 400),
          )}`,
        );
      return out;
    };
    await ok(d, "projects.archive", { projectId: a.projectId });
    await d.hooks?.pump?.();
    // an import finds a record by its words and names no id: the row of the archived project is refused, the rest is saved
    const imported = await okAs(d, "usr_olivia", "records.bulk_upsert", {
      type: "project",
      match: ["title"],
      rows: [
        { title: "Harbour", summary: "by import" },
        { title: "Lantern", summary: "by import" },
      ],
      idempotencyKey: "import",
    });
    assert.deepEqual(
      [
        imported.updated,
        (imported.refused as { row: number; message: string }[] | undefined)?.map((x) => [x.row, x.message]),
      ],
      [1, [[0, ARCHIVED_LINE]]],
      JSON.stringify(imported),
    );
    assert.deepEqual(
      await answers(ways(a)),
      ways(a).map(([cap]) => cap + ": archived"),
    );
    assert.deepEqual(
      await answers(allowed(a)),
      allowed(a).map(([cap]) => cap + ": yes"),
      "taking something out of it, talking about it and stopping it still work",
    );
    assert.deepEqual(
      await answers(ways(b)),
      ways(b).map(([cap]) => cap + ": yes"),
      "each of these is a real change in a project that is open",
    );

    // what somebody changed while offline comes in later, many in one call: each is asked by itself, and one that is refused does not hold up the rest
    const typed = (p: Made, title: string) => ({
      opId: "op-" + p.recordId,
      traceId: "ab".repeat(16),
      hlc: Date.now().toString(16) + "-0001-dev_offline",
      cap: "records.update",
      v: 1,
      entity: "project",
      id: p.recordId,
      input: { type: "project", recordId: p.recordId, patch: { title }, fields: { title } },
      baseSeq: {},
    });
    const sent = await fetch(d.url + "/sync/v1/push", {
      method: "POST",
      headers: { "content-type": "application/json", authorization: "Bearer usr_olivia" },
      body: JSON.stringify({
        deviceId: "dev_offline",
        epoch: 0,
        ops: [typed(a, "Late title"), typed(b, "Fine title")],
      }),
    });
    const got = (await sent.json()) as { data: { rejected: { opId: string; error: { message: string } }[] } };
    assert.equal(sent.status, 200, JSON.stringify(got));
    const refused = got.data.rejected.map((x) => [x.opId, x.error.message]);
    assert.deepEqual(refused, [["op-" + a.recordId, ARCHIVED_LINE]], "the device is told which one, and why");
    const titleNow = async (p: Made): Promise<string> =>
      (await ok(d, "records.get", { type: "project", recordId: p.recordId })).record.fields.title;
    assert.deepEqual([await titleNow(a), await titleNow(b)], ["Harbour", "Fine title"]);

    // the check finds what a thing hangs on by these names: one that is wrong would find nothing and let everything through. Last, because some are made when they are first used
    const space = new DatabaseSync(spaceStorePath(d.paths.root), { readOnly: true });
    const has = (sql: string): string | null => {
      const said: string[] = [];
      for (const look of [() => d.db!.all(sql), () => space.prepare(sql).all()])
        try {
          look();
          return null;
        } catch (e) {
          said.push(String((e as Error).message));
        }
      return said.join("; ");
    };
    const missing = Object.values(HANGS_ON).flatMap((tables) =>
      tables.map(([table, id, on]) => has(`SELECT ${id}, ${on.join(", ")} FROM ${table} LIMIT 1`)),
    );
    space.close();
    assert.deepEqual(
      missing.filter((x) => x !== null),
      [],
    );
  } finally {
    await w.stop();
  }
});
