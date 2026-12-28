// One call that gathers what a page shows first, started with the key check so the page opens in the same first two rounds.
import { createCapCaller, loadRoutes } from "./caps.ts";
import { liveTicket } from "../../../../../client/src/gateway/live-ticket.ts";
import { loadWhatsNew } from "../../startup/update/store.ts";
import { isV2Path, parseV2Path, plainPart } from "../../v2/path.ts";
import { deviceZone, offsetMinAt } from "../../../../../lib/zones.ts";
import { deviceNow } from "../device-now.ts";

export interface PageAnswer {
  cap: string;
  input: Record<string, unknown>;
  data: unknown;
}

export interface PageOpen {
  page: "home" | "chat" | "project";
  answers: Promise<readonly PageAnswer[] | null>;
  opened: Promise<string | null>;
  ticketFor(baseUrl: string, token: string): Promise<string>;
  touch: Promise<unknown>;
  /** The lock gate is passed: start the writes that may only happen once the person is in (the opening read mark and last seen). Safe to call more than once. */
  pass(): void;
  /** When the page answers settled on the device clock, or null before then. */
  readonly answersAt?: number | null;
  /** When the lock gate was passed on the device clock, or null before then. */
  readonly passedAt?: number | null;
  /** The last message sequence the opening read mark moved to, or null when the page open sent none. */
  readonly markedUpto?: number | null;
}

export interface PageOpenInput {
  baseUrl: string;
  token: string;
  pathname: string;
  now?: () => number;
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

function pathPage(pathname: string): { page: PageOpen["page"]; threadId?: string; projectId?: string } | null {
  if (!isV2Path(pathname)) return null;
  const parsed = parseV2Path(pathname);
  if (parsed.place === null && parsed.name === null) return { page: "home" };
  if (parsed.place === null) return null;
  const parts = parsed.place.split("/");
  if (parts.length !== 2) return null;
  const id = plainPart(parts[1] ?? "");
  if (id === "") return null;
  if (parts[0] === "c") return { page: "chat", threadId: id };
  if (parts[0] === "p") return { page: "project", projectId: id };
  return null;
}

function threadIdOfProject(projectId: string, answers: readonly PageAnswer[]): string {
  const projectAnswer = answers.find((a) => a.cap === "projects.get" && a.input.projectId === projectId);
  const project = projectAnswer && isRecord(projectAnswer.data) && isRecord(projectAnswer.data.project) ? projectAnswer.data.project : null;
  const channelId = project && typeof project.channelId === "string" ? project.channelId : "";
  if (channelId !== "") {
    const channelAnswer = answers.find((a) => a.cap === "channels.get" && a.input.channelId === channelId);
    const channel = channelAnswer && isRecord(channelAnswer.data) && isRecord(channelAnswer.data.channel) ? channelAnswer.data.channel : null;
    if (channel && typeof channel.mainThreadId === "string" && channel.mainThreadId !== "") return channel.mainThreadId;
  }
  const listedAnswer = answers.find((a) => a.cap === "threads.list_with_state" && a.input.projectId === projectId);
  const listed = listedAnswer && isRecord(listedAnswer.data) ? listedAnswer.data : null;
  const rows = listed && Array.isArray(listed.threads) ? listed.threads.map((r) => (isRecord(r) ? r : null)).filter((r): r is Record<string, unknown> => r !== null) : [];
  const row = rows.find((r) => r.kind === "chat") ?? rows[0];
  return row && typeof row.threadId === "string" ? row.threadId : "";
}

/** The last message sequence in the fetched chat page, which is the most the opening read mark may move to. */
function lastSeqShown(target: { page: PageOpen["page"]; threadId?: string; projectId?: string }, answers: readonly PageAnswer[] | null): number {
  if (answers === null) return 0;
  const threadId = target.page === "chat" ? target.threadId ?? "" : target.page === "project" ? threadIdOfProject(target.projectId ?? "", answers) : "";
  if (threadId === "") return 0;
  const listAnswer = answers.find((a) => a.cap === "chat.messages.list" && a.input.threadId === threadId);
  if (!listAnswer || !isRecord(listAnswer.data) || !Array.isArray(listAnswer.data.messages)) return 0;
  let max = 0;
  for (const message of listAnswer.data.messages) {
    if (!isRecord(message)) continue;
    const seq = message.threadSeq;
    if (typeof seq === "number" && Number.isInteger(seq) && seq > max) max = seq;
  }
  return max;
}

function start(o: PageOpenInput): PageOpen | null {
  const target = pathPage(o.pathname);
  if (target === null) return null;
  const now = o.now ?? deviceNow;
  let answersAt: number | null = null;
  let passedAt: number | null = null;
  let markedUpto: number | null = null;
  const pageInput: Record<string, unknown> =
    target.page === "home"
      ? { page: "home" }
      : target.page === "chat"
        ? { page: "chat", threadId: target.threadId }
        : { page: "project", projectId: target.projectId, tzOffsetMin: offsetMinAt(now(), deviceZone()) };
  // Every first call starts after the route table is ready, so none waits behind another answer.
  const ready = loadRoutes().then(
    () => undefined,
    () => undefined,
  );
  const caller = createCapCaller({ baseUrl: o.baseUrl, token: () => o.token });
  const answers: Promise<readonly PageAnswer[] | null> = ready
    .then(() => caller("home.page", pageInput))
    .then(
      (out) => {
        answersAt = now();
        if (!isRecord(out) || !Array.isArray(out.answers)) return null;
        const list: PageAnswer[] = [];
        for (const row of out.answers) {
          if (!isRecord(row) || typeof row.cap !== "string" || row.cap === "") continue;
          const input: Record<string, unknown> = isRecord(row.input) ? row.input : {};
          list.push({ cap: row.cap, input, data: row.data });
        }
        return list.length > 0 ? list : null;
      },
      () => {
        answersAt = now();
        return null;
      },
    );
  let past: () => void = () => undefined;
  const passed = new Promise<void>((resolve) => {
    let done = false;
    past = () => {
      if (done) return;
      done = true;
      passedAt = now();
      resolve();
    };
  });
  const opened: Promise<string | null> =
    target.page === "home"
      ? Promise.resolve(null)
      : passed
          .then(() => ready)
          .then(async () => {
            const upto = lastSeqShown(target, await answers);
            markedUpto = upto;
            const out = await caller(
              "home.opened",
              target.page === "chat" ? { threadId: target.threadId, upto } : { projectId: target.projectId, upto },
            );
            return isRecord(out) && out.ok === true && typeof out.threadId === "string" && out.threadId !== ""
              ? out.threadId
              : null;
          })
          .catch(() => null);
  const ticket = ready.then(() => liveTicket(o.baseUrl, o.token));
  void ticket.catch(() => null);
  let firstTicket: Promise<string> | null = ticket;
  const ticketFor = (baseUrl: string, token: string): Promise<string> => {
    const started = firstTicket;
    if (started !== null) {
      firstTicket = null;
      return started;
    }
    return liveTicket(baseUrl, token);
  };
  const touch = passed.then(() => ready).then(() => caller("devices.touch", {}));
  void touch.catch(() => null);
  void ready.then(() => loadWhatsNew()).catch(() => null);
  return {
    page: target.page,
    answers,
    opened,
    ticketFor,
    touch,
    pass: past,
    get answersAt() {
      return answersAt;
    },
    get passedAt() {
      return passedAt;
    },
    get markedUpto() {
      return markedUpto;
    },
  };
}
let primed: { key: string; open: PageOpen } | null = null;
const keyOf = (o: PageOpenInput): string => `${o.baseUrl}\u0000${o.token}\u0000${o.pathname}`;

/** Start the page's first reads once per page load; the shell reuses them when it opens, however long the lock gate took. A retry starts fresh. Returns null on an address that is not Home, a chat or a project. */
export function primePageOpen(o: PageOpenInput, opts?: { fresh?: boolean }): PageOpen | null {
  const key = keyOf(o);
  if (!opts?.fresh && primed !== null && primed.key === key) return primed.open;
  const open = start(o);
  if (open !== null) primed = { key, open };
  return open;
}

/** The lock gate is open: let the primed page open start its writes at once (the gate says so before the shell draws). */
export function passPageOpen(): void {
  primed?.open.pass();
}

/** Start the reads without sharing an earlier attempt (tests). */
export function startPageOpen(o: PageOpenInput): PageOpen | null {
  return start(o);
}
