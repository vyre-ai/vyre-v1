// Which repositories a session's git may open, asked again at every use (guard's ruling, 28 Dec): the ones the person named in the chat are open, any other private one is the person's question
// once per chat, and a public one is read without any sign-in. An address in the project's folder opens nothing: anybody who can change the folder can write one (guard, 31 Dec). A person who can no longer open the chat gets nothing private from it.
import http from "node:http";
import https from "node:https";
import { names, saidBy } from "../../../lib/git-scope.ts";
import type { SaidMessage } from "../../../lib/git-scope.ts";

export type Reach =
  /** The person named it, or said yes to it earlier in this chat. */
  | { may: "yes" }
  | { may: "ask"; people: readonly string[] }
  | { may: "no"; message: string };

/** How far back a chat is read for a repository the person named. */
const PAGES = 5;
const PAGE = 200;
const MAX_GRANTS = 5_000;

export interface ReachDeps {
  /** A read made as the person whose session it is. Throws when they may not. */
  call: (cap: string, input: unknown, person: string) => Promise<unknown>;
  upstream: URL;
}

export interface Reacher {
  of(person: string, threadId: string, repo: string): Promise<Reach>;
  /** The person said yes to this repository in this chat, with these people in it. Kept in memory: after a restart it is asked again. */
  allow(person: string, threadId: string, repo: string, people: readonly string[]): void;
  /** true: anybody may read it. false: GitHub does not show it without a sign-in. null: GitHub gave no clear answer. */
  isPublic(repo: string): Promise<boolean | null>;
  connected(person: string): Promise<boolean>;
}

export function createReach(d: ReachDeps): Reacher {
  const yes = new Map<string, ReadonlySet<string>>();
  const key = (person: string, threadId: string, repo: string): string =>
    `${person}\n${threadId}\n${repo.toLowerCase()}`;

  async function named(person: string, threadId: string, repo: string): Promise<boolean> {
    let before: number | undefined;
    for (let page = 0; page < PAGES; page++) {
      const got = (await d.call(
        "chat.messages.list",
        { threadId, limit: PAGE, ...(before === undefined ? {} : { before }) },
        person,
      )) as { messages?: Array<SaidMessage & { threadSeq?: number }>; hasMore?: boolean };
      const list = got.messages ?? [];
      if (list.some((m) => saidBy(m, person) && names(String(m.body ?? ""), repo))) return true;
      const oldest = Math.min(...list.map((m) => Number(m.threadSeq)));
      if (got.hasMore !== true || !Number.isFinite(oldest) || oldest === before) return false;
      before = oldest;
    }
    return false;
  }

  return {
    async of(person, threadId, repo) {
      if (!threadId.startsWith("thr_"))
        return { may: "no", message: "This work belongs to no chat, so it can read public repositories only." };
      let thread: { members?: Array<{ kind?: string; id?: string }> } | undefined;
      try {
        thread = ((await d.call("threads.get", { threadId }, person)) as { thread?: typeof thread }).thread;
      } catch {
        thread = undefined;
      }
      if (!thread) return { may: "no", message: "This chat can not be opened any more, so its GitHub access has ended." };
      const people = (thread.members ?? []).filter((m) => m.kind === "person" && m.id).map((m) => m.id!);
      const had = yes.get(key(person, threadId, repo));
      if (had && people.every((p) => had.has(p))) return { may: "yes" };
      // a name counts only while the person is alone with their agents: in a shared chat the others would read the repository through it
      if (people.every((p) => p === person)) {
        try {
          if (await named(person, threadId, repo)) return { may: "yes" };
        } catch {
          return { may: "ask", people };
        }
      }
      return { may: "ask", people };
    },
    allow(person, threadId, repo, people) {
      if (yes.size >= MAX_GRANTS) {
        const oldest = yes.keys().next().value;
        if (oldest !== undefined) yes.delete(oldest);
      }
      yes.set(key(person, threadId, repo), new Set(people));
    },
    isPublic(repo) {
      return new Promise((done) => {
        const url = new URL(`${d.upstream.origin}/${repo}.git/info/refs?service=git-upload-pack`);
        const req = (url.protocol === "http:" ? http : https).request(
          url,
          { method: "GET", headers: { "user-agent": "git/2.43 vyre-proxy" }, timeout: 10_000 },
          (r) => {
            const s = r.statusCode ?? 0;
            r.destroy();
            done(s === 200 ? true : s === 401 || s === 403 || s === 404 ? false : null);
          },
        );
        req.once("timeout", () => req.destroy(new Error("timeout")));
        req.once("error", () => done(null));
        req.end();
      });
    },
    async connected(person) {
      const me = (await d.call("github.me.status", {}, person).catch(() => null)) as {
        connected?: boolean;
        needsReconnect?: boolean;
        own?: string;
      } | null;
      return (me?.connected === true && me.needsReconnect !== true) || typeof me?.own === "string";
    },
  };
}
