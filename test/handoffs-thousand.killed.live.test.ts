// 1,000 pieces of work are handed from one agent to another while the server is killed at random moments (design part 15, test 1). Every one arrives, is answered, and none is there twice.
// Eight servers run side by side, 125 handoffs each, each killed three times. The caller does what a real one does: no answer means it asks again with the same key.
// Three agents share the work of a server, so none has more answers in a minute than one may post (an answer over that limit waits its turn: reply-outbox.test.ts).
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { call, connect, hostLog, newAgent, seededDir } from "./memory-live-kit.ts";
import { hold } from "./support/message-kill-server.ts";
import type { Held } from "./support/message-kill-server.ts";

const SERVERS = 8;
const EACH = 125;
const KILLS = 3;
// a runner that gives this file more time says so (scripts/lib/slow-list.mjs), and the limit below grows with it
const times = Math.min(4, Math.max(1, Number(process.env["VYRE_TEST_CAP_TIMES"]) || 1));
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

function modulesDb(dir: string): DatabaseSync {
  const db = new DatabaseSync(path.join(dir, "modules.db"), { readOnly: true });
  db.exec("PRAGMA busy_timeout = 5000");
  return db;
}
const count = (db: DatabaseSync, sql: string, ...args: string[]): number =>
  Number((db.prepare(sql).get(...args) as { n: number }).n);

test(
  "1,000 handoffs with the server killed at random moments: all arrive, none twice",
  { concurrency: SERVERS, timeout: 110_000 * times },
  async (t) => {
    // the answers get all the time the file has: a second, smaller limit ended the test on two weak cores while the last ones in line were still being answered
    const end = Date.now() + 95_000 * times;
    await Promise.all(
      Array.from({ length: SERVERS }, (_, s) =>
        t.test(`server ${s + 1}`, async (t) => {
          const dir = seededDir();
          const t0 = Date.now();
          const lap = (what: string): void => t.diagnostic(`${what} at ${Date.now() - t0} ms`);
          let up: Held = await hold(dir, { turnMs: 400 });
          t.after(() => {
            up.child.kill("SIGKILL");
            fs.rmSync(dir, { recursive: true, force: true });
          });
          await connect(up.d);
          const lena = await newAgent(up.d, "Lena");
          const takers = [await newAgent(up.d, "Dex"), await newAgent(up.d, "Mira"), await newAgent(up.d, "Tomo")];
          const made = await call(up.d, "chat.start", {
            kind: "chat",
            agentIds: [lena.id],
            idempotencyKey: "th-start",
          });
          const threadId = made.data.thread.threadId as string;

          const notes = Array.from({ length: EACH }, (_, i) => `piece-${s}-${String(i).padStart(3, "0")}-end`);
          const takerOf = new Map(notes.map((n, i) => [n, takers[i % takers.length]!.id as string]));
          const open = new Set(notes);
          const refused: string[] = [];
          const send = async (d: Held["d"], note: string): Promise<void> => {
            const r = await call(d, "chat.handoff", {
              threadId,
              toAgentId: takerOf.get(note)!,
              note,
              idempotencyKey: `th-${note}`,
            }).catch(
              () => null, // the server was killed under the call: it is sent again, as a caller does
            );
            if (r?.status === 200) open.delete(note);
            else if (r) refused.push(`${r.status} ${JSON.stringify(r.data).slice(0, 200)}`);
          };
          const lane = async (d: Held["d"], list: string[]): Promise<void> => {
            const todo = [...list];
            await Promise.all(
              Array.from({ length: 6 }, async () => {
                for (let n = todo.shift(); n !== undefined; n = todo.shift()) await send(d, n);
              }),
            );
          };

          const caught: string[] = [];
          for (let k = 1; k <= KILLS; k++) {
            const at = Math.round(Math.random() * 2_000);
            const sending = lane(
              up.d,
              notes.slice(0, Math.ceil((EACH * k) / KILLS)).filter((n) => open.has(n)),
            );
            await wait(at);
            up.child.kill("SIGKILL");
            assert.equal(await up.gone, "SIGKILL");
            await sending;
            const db = modulesDb(dir);
            const n = (state: string): number =>
              count(db, "SELECT COUNT(*) AS n FROM engine_thread_queue WHERE state = ?", state);
            caught.push(`${at} ms: ${open.size} not confirmed, ${n("queued")} waiting, ${n("running")} running`);
            db.close();
            // slow turns, so a kill finds some half done; after the last kill there is nothing left to catch
            up = await hold(dir, { turnMs: k < KILLS ? 400 : 50 });
          }
          t.diagnostic(caught.join(" | "));
          lap("last start");
          for (let round = 0; open.size > 0 && round < 5; round++) await lane(up.d, [...open]);
          assert.equal(open.size, 0, `not taken: ${refused.slice(-3).join("\n")}`);

          lap("all taken");
          const db = modulesDb(dir);
          t.after(() => db.close());
          const answered = (note: string): number =>
            count(
              db,
              `SELECT COUNT(*) AS n FROM chat_message a WHERE a.kind = 'agent' AND a.author = ? AND a.body LIKE ? AND a.thread IN
               (SELECT thread FROM chat_message WHERE body = ?)`,
              takerOf.get(note)!,
              `%${note}%`,
              note,
            );
          while (notes.some((n) => answered(n) === 0) && Date.now() < end) await wait(300);
          // anything that would come twice is lined up or running now; it is over when nothing is left
          const busy = (): number =>
            count(db, "SELECT COUNT(*) AS n FROM engine_thread_queue WHERE state IN ('queued', 'running')");
          while (busy() > 0 && Date.now() < end) await wait(200);
          // work not in the queue yet may still stand in the event log before it, so "0 in the queue" alone does not mean lost
          const state = `${notes.filter((n) => answered(n) === 0).length} without an answer, ${busy()} in the queue`;
          lap(state);
          await wait(1_000);

          const wrong = notes
            .map((note) => ({
              note,
              chats: count(db, "SELECT COUNT(*) AS n FROM chat_thread WHERE title = ?", note),
              arrived: count(db, "SELECT COUNT(*) AS n FROM chat_message WHERE body = ?", note),
              answers: answered(note),
            }))
            .filter((x) => x.chats !== 1 || x.arrived !== 1 || x.answers !== 1);
          assert.deepEqual(wrong, [], `${state}\n${hostLog(up.d)}`);
          assert.equal(busy(), 0, "nothing is left waiting");
        }),
      ),
    );
  },
);
