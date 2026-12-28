// What a chat, task or Forum call still has to announce. Such a call saves its rows in modules.db while it runs and its events reach events.db only when it is done, so a server killed in between keeps a message nobody was told of, or a task that is listed and that nobody may open (its access is made from its news).
// Each event is therefore also written here, in modules.db, the moment the handler makes it (in the same transaction as the message or the task, where the handler uses one). The rows go when the call's commit landed, or when the
// call failed and announces nothing. Whatever is left at a start was owed by a call that was killed: it is committed then through invoke.commitEvents, under the ids it was made with, so an event that did land is not
// written a second time. When the log refuses the events and the server goes on (a full disk), the call is tried again here within seconds, and before the next call that changes something, so nobody waits for a
// restart. Only the calls of the chat, tasks and forum modules and the ones in KEPT. Most hooks make their events again when they run again; one that finds its work done and says nothing the second time belongs in KEPT.
import type { CapabilityDef } from "../../../packages/contracts/src/types.ts";
import type { EmitOpts } from "../../../packages/contracts/src/ctx.ts";
import type { EventEnvelope } from "../../../packages/contracts/src/envelope.ts";
import type { CommitEvents, CtxSeed } from "../invoke.ts";
import { nameKeys, pastedKeys } from "../../../lib/pasted-keys.ts";
import { replayActors } from "./record-announce.ts";
import type { HostDb } from "./sqlite.ts";

/** One call's part of the list. */
export interface OwedCall {
  add(ev: EventEnvelope, subject: string, opts?: EmitOpts): void;
  /** The events are in the log, or the call failed and announces nothing. */
  settled(): void;
  /** The log refused the events and the server goes on: `again` is tried until it works. */
  refused(again: () => Promise<void>): void;
}
export interface OwedEvents {
  /** null for a call whose events are not kept */
  open(c: CapabilityDef, input: unknown, seed: CtxSeed, trace: NonNullable<CtxSeed["trace"]>, depth: number): OwedCall | null;
  /** Try once more what the log refused, oldest first. Costs nothing when nothing waits; never throws. */
  retry(): Promise<void>;
}
/** The wait before the log is asked again: doubled each time, up to the longest. */
const FIRST_RETRY_MS = 1_000;
const LONGEST_RETRY_MS = 30_000;
const KEPT_MODULES = new Set(["chat", "tasks", "forum"]);
/** Beside those modules': a routine that was started moved its time on, so if nobody hears of the start, that day's work is lost. And a Run that was started: asked again it answers the same Run and tells nobody. */
const KEPT = new Set([
  "agents.routine.fire",
  "agents.routine.run_now",
  "runs.start",
  // a folder is saved before anybody is told whose it is: unannounced, nobody can open it, its maker neither, and its name stays taken
  "files.folder.create",
  // the agent of somebody who left (modules/agents/left-behind.ts): once it is paused or has its next person, these find nothing left to do and would never say so
  "host.hook.consumer.agents.person_left",
  "host.hook.consumer.agents.left_ask",
  "host.hook.periodic.agents.left_behind",
]);

interface OwedEvent {
  name: Parameters<CommitEvents>[3][number]["name"];
  subject: string;
  payload: unknown;
  id: string;
  opts?: EmitOpts;
}
interface OwedHead {
  cap: string;
  input: unknown;
  seed: CtxSeed;
  depth: number;
}

/** What was asked, without the keys in its words: the call itself moves a pasted key into the Vault, but this is written from what was typed. The replay reads who and which thing from it, never the words. */
const withoutKeys = (input: unknown): unknown =>
  JSON.parse(JSON.stringify(input ?? null, (_, v: unknown) => (typeof v === "string" ? nameKeys(v, pastedKeys(v).map((k) => ({ value: k.value, name: k.label }))) : v)));

export function createOwedEvents(o: { db: Pick<HostDb, "all" | "run" | "exec">; say: (msg: string, attrs: Record<string, unknown>) => void }) {
  o.db.exec(
    `CREATE TABLE IF NOT EXISTS host_owed_event (call TEXT NOT NULL, n INTEGER NOT NULL, head TEXT, event TEXT NOT NULL, PRIMARY KEY (call, n))`,
  );
  // read before this server takes a call: these are the calls the last one was killed in, in the order they were made
  const left = (o.db.all("SELECT call FROM host_owed_event WHERE n = 0 ORDER BY rowid") as { call: string }[]).map((r) => r.call);
  const drop = (call: string): void => void o.db.run("DELETE FROM host_owed_event WHERE call = ?", call);

  const waiting: { call: string; again: () => Promise<void>; settled: () => void }[] = [];
  let busy = false;
  let stopped = false;
  let wait = FIRST_RETRY_MS;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const later = (): void => {
    if (timer || stopped || waiting.length === 0) return;
    timer = setTimeout(() => {
      timer = undefined;
      void retry();
    }, wait);
    timer.unref();
    wait = Math.min(wait * 2, LONGEST_RETRY_MS);
  };
  const retry = async (): Promise<void> => {
    // one at a time, and nobody waits for a try that is going on: the commit itself may lead to a chat call
    if (busy || stopped || waiting.length === 0) return;
    busy = true;
    try {
      while (waiting.length > 0 && !stopped) {
        const first = waiting[0]!;
        await first.again();
        waiting.shift();
        first.settled();
        wait = FIRST_RETRY_MS;
        o.say("chat.owed_events_retried", { call: first.call });
      }
    } catch (e) {
      o.say("chat.owed_events_refused", { waiting: waiting.length, error: e instanceof Error ? e.message : String(e) });
    } finally {
      busy = false;
      later();
    }
  };

  const open: OwedEvents["open"] = (c, input, seed, trace, depth) => {
    if (!KEPT.has(c.name) && (!KEPT_MODULES.has((c as { module?: string }).module ?? "") || c.name.startsWith("host."))) return null;
    let call = ""; // the id of its first event
    let n = 0;
    const settled = (): void => {
      if (n === 0) return;
      try {
        drop(call);
      } catch (e) {
        // the call itself went well: a row left behind is looked up in the log at the next start and dropped there
        o.say("chat.owed_events_not_dropped", { call, error: e instanceof Error ? e.message : String(e) });
      }
    };
    return {
      settled,
      refused(again) {
        if (n === 0) return;
        waiting.push({ call, again, settled });
        later();
      },
      add(ev, subject, opts) {
        // who, for whom and where from: what the events are stamped and labelled with. Never a token or an approval.
        const head: OwedHead | null =
          n > 0
            ? null
            : {
                cap: c.name,
                input: withoutKeys(input),
                depth,
                seed: {
                  space: seed.space,
                  principal: { kind: seed.principal.kind, id: seed.principal.id },
                  actingFor: seed.actingFor,
                  trace,
                  run: seed.run,
                  thread: seed.thread,
                  origin: seed.origin,
                  device: seed.device,
                  // a new agent's folder is closed by who asked for it (gateway/resources.ts makesAgentHome): forgotten here, it would come back open
                  ...(seed.callerModule !== undefined ? { callerModule: seed.callerModule } : {}),
                },
              };
        if (n === 0) call = ev.id;
        const event: OwedEvent = { name: ev.type as OwedEvent["name"], subject, payload: ev.payload, id: ev.id, ...(opts ? { opts } : {}) };
        o.db.run("INSERT INTO host_owed_event (call, n, head, event) VALUES (?, ?, ?, ?)", call, n, head && JSON.stringify(head), JSON.stringify(event));
        n++;
      },
    };
  };

  /** Announce what the last server still owed. Answers how many calls were made good; one that cannot be is kept for the next start. */
  const replay = async (a: {
    commit: CommitEvents;
    /** are all these events in the log already */
    landed: (ids: string[]) => boolean;
    exists: (id: string) => boolean;
    spaceOwner: () => string | null;
  }): Promise<number> => {
    let made = 0;
    for (const call of left.splice(0)) {
      try {
        const rows = o.db.all("SELECT head, event FROM host_owed_event WHERE call = ? ORDER BY n", call) as { head: string | null; event: string }[];
        const head = JSON.parse(rows[0]!.head!) as OwedHead;
        const events = rows.map((r) => JSON.parse(r.event) as OwedEvent);
        if (!a.landed(events.map((e) => e.id))) {
          const { principal, actingFor } = head.seed;
          // the server's own services are not in the access list, and are never gone
          const who =
            principal.kind === "service"
              ? { actor: principal.id, ...(actingFor ? { actingFor } : {}) }
              : replayActors({ actor: principal.id, ...(actingFor ? { onBehalf: actingFor } : {}) }, a.exists, a.spaceOwner());
          if (!who) throw new Error("neither the caller nor the Space owner exists");
          const kind = who.actor === principal.id ? principal.kind : "person";
          await a.commit(head.cap, head.input, { ...head.seed, principal: { kind, id: who.actor }, actingFor: who.actingFor }, events, { depth: head.depth });
          made++;
        }
        drop(call);
      } catch (e) {
        o.say("chat.owed_events_failed", { call, error: e instanceof Error ? e.message : String(e) });
      }
    }
    if (made) o.say("chat.owed_events_announced", { made });
    return made;
  };
  /** The server closes: what still waits is announced at the next start. */
  const stop = (): void => {
    stopped = true;
    clearTimeout(timer);
  };
  return { open, retry, replay, stop };
}
