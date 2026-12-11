// The db worker: the only thread that touches events.db. Appends queue here and commit as one transaction when 2 ms have passed or 64 are waiting (group commit);
// every other call runs at once. The main thread never runs SQL.
import { parentPort, workerData } from "node:worker_threads";
import { DatabaseSync } from "node:sqlite";
import { LogStore } from "./store.ts";
import { IdempotencyTable } from "../idempotency/table.ts";
import type { NewEvent } from "./types.ts";
import { compact, compactSeqs } from "../events/compact.ts";
import { forgetField } from "../events/forget-field.ts";

export interface WorkerInit {
  path: string;
  space: string;
  windowMs: number;
  maxBatch: number;
}
const init = workerData as WorkerInit;
const port = parentPort!;

let store: LogStore = undefined as unknown as LogStore;
let idem: IdempotencyTable = undefined as unknown as IdempotencyTable;
try {
  store = new LogStore({ db: new DatabaseSync(init.path), space: init.space });
  idem = new IdempotencyTable(store.db);
  port.postMessage({ ready: true, head: store.head });
} catch (e) {
  port.postMessage({
    ready: false,
    error: { code: (e as { code?: string }).code ?? "internal", message: (e as Error).message },
  });
}

// one entry per message: a single append, or the events of one call (append_group), which are written as one unit and never split across two commits
let queue: { req: number; evs: NewEvent[]; many: boolean }[] = [];
let queued = 0;
let timer: ReturnType<typeof setTimeout> | null = null;

function flush(): void {
  if (timer) {
    clearTimeout(timer);
    timer = null;
  }
  if (!queue.length) return;
  const batch = queue;
  queue = [];
  queued = 0;
  const evs: NewEvent[] = [];
  const groups: (number | undefined)[] = [];
  for (const b of batch)
    for (const ev of b.evs) {
      evs.push(ev);
      groups.push(b.many ? b.req : undefined);
    }
  const results = store.appendBatch(evs, groups);
  let at = 0;
  for (const b of batch) {
    const mine = results.slice(at, at + b.evs.length);
    at += b.evs.length;
    port.postMessage({ req: b.req, ok: true, value: b.many ? mine : mine[0], batch: evs.length });
  }
}

port.on("message", (m: { req: number; op: string; args?: any }) => {
  try {
    switch (m.op) {
      case "append":
        queue.push({ req: m.req, evs: [m.args], many: false });
        queued += 1;
        if (queued >= init.maxBatch) flush();
        else if (!timer) timer = setTimeout(flush, init.windowMs);
        return;
      case "append_group":
        queue.push({ req: m.req, evs: m.args, many: true });
        queued += m.args.length;
        if (queued >= init.maxBatch) flush();
        else if (!timer) timer = setTimeout(flush, init.windowMs);
        return;
      case "flush":
        flush();
        return port.postMessage({ req: m.req, ok: true, value: null });
      case "get":
        return port.postMessage({ req: m.req, ok: true, value: store.get(m.args.seq) });
      case "read":
        return port.postMessage({ req: m.req, ok: true, value: store.read(m.args) });
      case "verify": {
        // one page of the chain per turn of this thread: the appends and reads that arrive meanwhile are served between pages (a whole-chain check of 1.3M events was 15 to 25 s of nothing else)
        const steps = store.verifySteps(m.args);
        const next = (): void => {
          try {
            const r = steps.next();
            if (r.done) port.postMessage({ req: m.req, ok: true, value: r.value });
            else setImmediate(next);
          } catch (e) {
            port.postMessage({
              req: m.req,
              ok: false,
              error: { code: (e as { code?: string }).code ?? "internal", message: (e as Error).message },
            });
          }
        };
        return next();
      }
      case "proves":
        return port.postMessage({ req: m.req, ok: true, value: store.proves(m.args.seq) });
      case "erase":
        return port.postMessage({ req: m.req, ok: true, value: store.erase(m.args.seq) });
      case "compact":
        flush();
        compact(store, m.args.subject, {
          db: store.db,
          ...(m.args.vacuum === undefined ? {} : { vacuum: m.args.vacuum }),
        }).then(
          (value) => port.postMessage({ req: m.req, ok: true, value }),
          (e: Error) =>
            port.postMessage({
              req: m.req,
              ok: false,
              error: { code: (e as { code?: string }).code ?? "internal", message: e.message },
            }),
        );
        return;
      case "compact_seqs":
        flush();
        compactSeqs(store, m.args.seqs, {
          db: store.db,
          ...(m.args.vacuum === undefined ? {} : { vacuum: m.args.vacuum }),
        }).then(
          (value) => port.postMessage({ req: m.req, ok: true, value }),
          (e: Error) =>
            port.postMessage({
              req: m.req,
              ok: false,
              error: { code: (e as { code?: string }).code ?? "internal", message: e.message },
            }),
        );
        return;
      case "head":
        return port.postMessage({ req: m.req, ok: true, value: store.head });
      case "idem_get":
        return port.postMessage({ req: m.req, ok: true, value: idem.get(m.args.key, Date.now()) });
      case "idem_put":
        return port.postMessage({
          req: m.req,
          ok: true,
          value: idem.put(m.args.key, m.args.principal, m.args.cap, m.args.rec, Date.now()),
        });
      case "idem_settle":
        return port.postMessage({
          req: m.req,
          ok: true,
          value: idem.settle(m.args.key, m.args.principal, m.args.cap, m.args.rec, Date.now()),
        });
      case "idem_forget_field":
        return port.postMessage({ req: m.req, ok: true, value: forgetField(store.db, m.args.type, m.args.field) });
      case "idem_forget_text":
        return port.postMessage({ req: m.req, ok: true, value: idem.forgetText(m.args.needles as string[]) });
      case "idem_purge":
        return port.postMessage({ req: m.req, ok: true, value: idem.purge(Date.now()) });
      case "close":
        flush();
        store.close();
        return port.postMessage({ req: m.req, ok: true, value: null });
      default:
        return port.postMessage({ req: m.req, ok: false, error: { code: "internal", message: `unknown op ${m.op}` } });
    }
  } catch (e) {
    port.postMessage({
      req: m.req,
      ok: false,
      error: { code: (e as { code?: string }).code ?? "internal", message: (e as Error).message },
    });
  }
});
