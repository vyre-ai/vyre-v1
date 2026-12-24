// A run the agent started and never read again still cost money. When the proxy sees a metered run start and not be over (egress-meter.ts pendingRun), it keeps the run's id, the item and the chat; a sweep on the
// host then asks after each run itself, as the proxy and with the item's key, until it is over or a day has passed, and records its cost once under the provider's own id. No agent is involved. The question
// is a GET the item allows (its hosts, paths and methods are checked as for any request), is a recorded use of the key like any other, and goes only to a public address.
//
// What is kept is the run's id and the key's handle, never its value: the value is asked of the Vault again at each check. Pending runs are kept through a store the host installs (SweepDeps.store: the Vault's own table), so a restart does not forget a run that is spending money; without a store they are in memory only.
import dns from "node:dns/promises";
import https from "node:https";
import type { IncomingHttpHeaders } from "node:http";
import net from "node:net";
import { refusalOf } from "./egress-policy.ts";
import { ownNetworks } from "./egress-policy.ts";
import { leakGuard } from "./egress-leak.ts";
import { recordKeyUse } from "./egress-ledger.ts";
import { PRICES, costOf, recordSpend, scanner } from "./egress-meter.ts";
import { createSecretEdge, hostKey } from "./egress-secrets.ts";

export interface Pending {
  host: string;
  /** The provider's id of the run. */
  id: string;
  itemId: string;
  /** The Vault handle the key came from, to ask for its value again. */
  ref?: string;
  asker?: string;
  hosts: string[];
  paths?: string[];
  methods?: string[];
  places?: string[];
  threadId?: string;
  turnId?: string;
}

export interface Reply {
  status: number;
  headers: IncomingHttpHeaders;
  body: Buffer;
}

export interface SweepDeps {
  /** The time, in ms. */
  now(): number;
  /** Every so often, until the returned handle is cancelled. */
  every(ms: number, fn: () => void): { cancel(): void };
  /** What the item allows now (its hosts, paths, methods, places), or null when it is gone. Asked at every check, so an owner who narrows an item is obeyed at once. Absent: the copy kept when the run started. */
  rulesOf?(
    itemId: string,
  ): Promise<{ hosts: string[]; paths?: string[]; methods?: string[]; places?: string[] } | null>;
  /** The value of a Vault handle, for the person it belongs to. Rejects when it cannot be had now. */
  fetchSecret(ref: string, asker?: string): Promise<string>;
  /** One GET over TLS to a host, with these headers. Default: `guardedGet`. */
  get?: (host: string, path: string, headers: Record<string, string>) => Promise<Reply>;
  /** Where the runs being watched are kept between restarts: add one, drop one, list them all. Absent: memory only. */
  store?: {
    add(p: Pending & { since: number; expiresAt: number }): Promise<void>;
    done(host: string, id: string): Promise<void>;
    list(): Promise<Array<Pending & { since: number; expiresAt: number }>>;
  };
  /** Read the store as soon as the sweep is installed, and keep the timer going while it cannot be read: the daemon sets it, so a restart takes back the runs that were spending. Default: at the first sweep. */
  restoreAtStart?: boolean;
  /** How often to look. Default 5 minutes. */
  everyMs?: number;
}

/** How long a run is watched. */
export const WATCH_MS = 24 * 3_600_000;
const MAX_PENDING = 500;

const pending = new Map<string, Pending & { since: number }>();
let deps: SweepDeps | null = null;
let timer: { cancel(): void } | null = null;
let restored: Promise<void> = Promise.resolve();
let needRestore = false;
let sweeping = false;

/** The host installs what the sweep needs (a clock, the Vault). Null takes it away and stops the sweep. */
export function setSweep(d: SweepDeps | null): void {
  deps = d;
  // The store is read at once when the host says it is starting for good (`restoreAtStart`), else at the first sweep.
  restored = d?.store && d.restoreAtStart ? restore(d) : Promise.resolve();
  needRestore = !!d?.store && !d.restoreAtStart;
  if (d === null) stopTimer();
}

/** Runs the store still holds (from before a restart) are taken back; one whose day has passed is dropped. An unreadable store is tried again by the next sweep. */
async function restore(d: SweepDeps): Promise<void> {
  try {
    const rows = (await d.store?.list()) ?? [];
    for (const { expiresAt, ...p } of rows) {
      if (expiresAt <= d.now())
        void d.store?.done(p.host, p.id).catch(() => undefined); // standard-ok: an expired row left behind is dropped at the next start
      else if (!pending.has(`${p.host} ${p.id}`)) pending.set(`${p.host} ${p.id}`, p);
    }
    if (pending.size > 0 && timer === null)
      timer = d.every(d.everyMs ?? 300_000, () => void sweepOnce().catch(() => undefined)); // standard-ok: a sweep that fails is tried again at the next turn of the timer
  } catch {
    needRestore = true; // the store could not be read yet: the next sweep reads it again
    if (timer === null) timer = d.every(d.everyMs ?? 300_000, () => void sweepOnce().catch(() => undefined)); // standard-ok: a sweep that fails is tried again at the next turn of the timer
  }
}

/** Forget a run here and in the store. */
async function drop(mapKey: string): Promise<void> {
  const p = pending.get(mapKey);
  pending.delete(mapKey);
  if (p) await deps?.store?.done(p.host, p.id).catch(() => undefined); // standard-ok: a row left behind is dropped when it expires or is asked after again
}

export const pendingCount = (): number => pending.size;
export function clearPending(): void {
  pending.clear();
  stopTimer();
}

function stopTimer(): void {
  timer?.cancel();
  timer = null;
}

/** Remember a run to ask after. Nothing is kept when no sweep is installed. */
export function registerPending(p: Pending): void {
  if (deps === null) return;
  const key = `${p.host} ${p.id}`;
  if (!pending.has(key)) {
    if (pending.size >= MAX_PENDING) void drop(pending.keys().next().value as string);
    const since = deps.now();
    pending.set(key, { ...p, since });
    void deps.store?.add({ ...p, since, expiresAt: since + WATCH_MS }).catch(() => undefined); // standard-ok: a run not kept is still watched until a restart
  }
  if (timer === null) timer = deps.every(deps.everyMs ?? 300_000, () => void sweepOnce().catch(() => undefined)); // standard-ok: a sweep that fails is tried again at the next turn of the timer
}

/** One GET to a public address over TLS that is checked for its name: the sweep's own way out. */
export async function guardedGet(host: string, path: string, headers: Record<string, string>): Promise<Reply> {
  const ips =
    net.isIP(host) !== 0 ? [host] : (await dns.lookup(host, { all: true, verbatim: true })).map((a) => a.address);
  const own = ownNetworks();
  if (ips.length === 0 || ips.some((ip) => refusalOf(ip, own) !== null))
    throw new Error("that host is not one to be reached");
  return new Promise((resolve, reject) => {
    const req = https.request(
      {
        host: ips[0] as string,
        servername: host,
        method: "GET",
        path,
        headers: { ...headers, host, connection: "close", "accept-encoding": "identity" },
        rejectUnauthorized: true,
        timeout: 20_000,
      },
      (res) => {
        const chunks: Buffer[] = [];
        let n = 0;
        res.on("data", (c: Buffer) => {
          n += c.length;
          if (n <= 1_048_576) chunks.push(c);
        });
        res.on("end", () =>
          resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks) }),
        );
        res.on("error", reject);
      },
    );
    req.on("timeout", () => req.destroy(new Error("no answer")));
    req.on("error", reject);
    req.end();
  });
}

/** Ask after every run that is still going. A run is dropped when it is over and recorded, when its day has passed, or when the item no longer allows the question. One that could not be asked (the Vault, the ledger, the network) is asked again next time. */
export async function sweepOnce(): Promise<void> {
  const d = deps;
  if (d === null || sweeping) return; // one sweep at a time: a slow one is not overtaken by the next turn of the timer
  sweeping = true;
  try {
    await sweepAll(d);
  } finally {
    sweeping = false;
  }
}

async function sweepAll(d: SweepDeps): Promise<void> {
  if (needRestore) {
    needRestore = false;
    restored = restore(d);
  }
  await restored;
  for (const [mapKey, p] of [...pending]) {
    if (d.now() - p.since > WATCH_MS) {
      await drop(mapKey);
      continue;
    }
    const price = PRICES[p.host];
    const ask = price?.poll?.(p.id);
    if (!price || !ask || p.ref === undefined) {
      await drop(mapKey);
      continue;
    }
    let now: { hosts: string[]; paths?: string[]; methods?: string[]; places?: string[] } = p;
    if (d.rulesOf) {
      try {
        const cur = await d.rulesOf(p.itemId);
        if (cur === null || cur.hosts.length === 0 || !cur.hosts.includes(p.host)) {
          await drop(mapKey); // the item is gone, or its owner no longer lets this key go there
          continue;
        }
        now = cur;
      } catch {
        continue; // the rules cannot be read now: later
      }
    }
    let value: string;
    try {
      value = await d.fetchSecret(p.ref, p.asker);
    } catch {
      continue; // the Vault cannot give it now (locked, away): later
    }
    // the same rules as any request: the item's hosts, paths and methods decide whether this question may carry the key
    const edge = createSecretEdge();
    try {
      let placeholder: string;
      try {
        placeholder = edge.attach({
          itemId: p.itemId,
          value,
          hosts: now.hosts,
          ...(now.paths && now.paths.length > 0 ? { paths: now.paths } : {}),
          ...(now.methods && now.methods.length > 0 ? { methods: now.methods } : {}),
          ...(now.places && now.places.length > 0 ? { places: now.places } : {}),
        });
      } catch {
        await drop(mapKey); // the item can no longer be used this way
        continue;
      }
      const filled = edge.fill(hostKey(p.host, 443), ask.headers(placeholder), {
        method: "GET",
        path: ask.path,
      });
      if (filled.filled.length === 0) {
        await drop(mapKey); // the item does not allow this question
        continue;
      }
      try {
        await recordKeyUse({ itemId: p.itemId, host: p.host, method: "GET", action: "filled" });
      } catch {
        continue; // nothing records the use: the key is not used; later
      }
      let reply: Reply;
      try {
        reply = await (d.get ?? guardedGet)(p.host, ask.path, filled.headers as Record<string, string>);
      } catch {
        continue;
      }
      if (reply.status === 404 || reply.status === 410) {
        await drop(mapKey);
        continue;
      }
      if (leakGuard(filled.values).has(reply.body.toString("latin1"))) {
        await drop(mapKey); // the host returned the key: the answer is not read further
        continue;
      }
      const look = scanner(price);
      look.feed(reply.body);
      const c = costOf(p.host, { method: "GET", path: ask.path, watched: true }, reply.status, reply.headers, {
        whole: reply.body,
        scanned: look.result(),
      });
      if (c === null) {
        if (reply.status >= 200 && reply.status < 300 && look.result().finished) await drop(mapKey); // over, and nothing to pay
        continue; // still going (or the question failed): later
      }
      try {
        await recordSpend({
          tool: p.host,
          costMicros: c.micros,
          estimated: c.estimated,
          key: c.key ?? p.id,
          ...(c.unknown ? { unknown: true } : {}),
          ...(p.threadId ? { threadId: p.threadId } : {}),
          ...(p.turnId ? { turnId: p.turnId } : {}),
        });
        await drop(mapKey);
      } catch {
        continue; // not recorded: asked again, and the unique key makes a second record harmless
      }
    } finally {
      edge.close();
    }
  }
  if (pending.size === 0) stopTimer();
}
