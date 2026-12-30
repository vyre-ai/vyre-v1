// The chats of a company with a past: in every release two people talk with an agent and one chat gets a name by hand, and the newest version must go on with all of them (Ivan's two finds of 27 Dec 2026).
// The servers are the real ones. Only the AI is a stand-in: it stands where a release keeps the AI program it installed itself, so every release finds it and its sandbox lets it be read.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { unlockVault } from "./lib.ts";

type Json = Record<string, any>; // standard-ok: JSON of unknown shape, read by a test tool
type Call = (base: string, token: string | null, cap: string, input: Json) => Promise<Json>;
type Who = "owner" | "priya";
const PEOPLE: readonly Who[] = ["owner", "priya"];
const REPO = path.join(import.meta.dirname, "../..");
/** 1.0 gives its first answer 100 seconds after a start on the large company. */
const ANSWER_MS = 5 * 60_000;
const TYPED = "Bookkeeping, named by hand";

export interface OldChat {
  who: Who;
  release: string;
  threadId: string;
  /** What the person said in it, one unlike all others. */
  words: string;
  /** The name the person gave it, when they did. */
  name?: string;
}
/** One start of the AI program: the session it goes on with, or null for a new one, and the tools it was given. */
export interface AiStart {
  resume: string | null;
  session: string;
  names: string[];
}

/** Puts the stand-in AI where this release looks for the Claude Code it installed: a folder with the version it asks for (engine-pins.ts of that release). */
export function standIn(data: string, release: string): void {
  const pins = fs.readFileSync(path.join(release, "modules/engine/engine-pins.ts"), "utf8");
  const version = /program: "claude",\s+version: "([^"]+)"/.exec(pins)?.[1];
  if (version === undefined) throw new Error("this release does not say which Claude Code it wants");
  const dir = path.join(data, "engines", "claude", version);
  fs.mkdirSync(dir, { recursive: true });
  fs.copyFileSync(path.join(import.meta.dirname, "stand-in-ai.mjs"), path.join(dir, "stand-in-ai.mjs"));
  fs.copyFileSync(path.join(REPO, "host/tests/fixtures/fake-cli-driver/fake-cli.mjs"), path.join(dir, "fake-cli.mjs"));
  fs.writeFileSync(path.join(dir, "claude"), `#!/bin/sh\nexec "${process.execPath}" "${path.join(dir, "stand-in-ai.mjs")}" "$@"\n`, { mode: 0o755 });
}

/** What a session that goes on is no longer given: the AI is told those tools are gone. A list that could not be read is a fault too, or this would prove nothing. */
export function lostTools(starts: readonly AiStart[]): string[] {
  const told = new Map<string, Set<string>>();
  const faults: string[] = [];
  for (const s of starts) {
    if (s.names.length === 0 || s.names.some((n) => /^(ERROR|TIMEOUT)/.test(n))) faults.push(`the AI could not read its tools: ${s.names.join() || "none"}`);
    const before = told.get(s.resume ?? "") ?? new Set<string>();
    const gone = [...before].filter((n) => !s.names.includes(n));
    if (gone.length > 0) faults.push(`a chat that goes on lost ${gone.length} of its tools: ${gone.slice(0, 6).join(", ")}`);
    told.set(s.session, new Set([...before, ...s.names]));
  }
  return faults;
}

/** The starts of the AI program so far, oldest first, from the notes the stand-in keeps in each engine home. */
export function aiStarts(data: string): AiStart[] {
  return fs
    .readdirSync(data, { recursive: true, encoding: "utf8" })
    .filter((f) => path.basename(f) === "ai-starts.jsonl")
    .flatMap((f) => fs.readFileSync(path.join(data, f), "utf8").trim().split("\n"))
    .map((l) => JSON.parse(l) as AiStart & { at: number })
    .sort((a, b) => a.at - b.at);
}

export class OldChats {
  readonly made: OldChat[] = [];
  /** The longest wait for an answer in milliseconds. chain.ts sets it back at every start. */
  longest = 0;
  #main: { agentId: string; threadId: string } | null = null;
  /** Whether the main chat got a name typed by hand. From beta 24 on it keeps the agent's name and takes no other. */
  #typed = false;
  readonly #witness: Json;
  readonly #call: Call;
  constructor(witness: Json, call: Call) {
    this.#witness = witness;
    this.#call = call;
  }

  /** Signs both people in as the app does: the key to their Vault goes to the server again after every start. */
  async #tokens(base: string): Promise<Record<Who, string>> {
    const one = async (who: Who): Promise<string> => {
      const { username, password } = this.#witness["people"][who] as Json;
      const r = await this.#call(base, null, "identity.sign_in", { username, password, deviceName: "Chain", deviceClass: "web" });
      const token = String(r["session"]["token"]);
      const open = await unlockVault(base, token, password);
      if (!open.ok) throw new Error(`the Vault of ${who} did not open: ${open.why}`);
      return token;
    };
    const [owner, priya] = await Promise.all(PEOPLE.map(one));
    return { owner: owner!, priya: priya! };
  }

  async #connect(base: string, token: string): Promise<void> {
    const { folder } = await this.#call(base, token, "vault.folders.create", { name: "AI accounts", scope: "mine" });
    const { flowId } = await this.#call(base, token, "providers.subscription_start", { providerKey: "claude-code" });
    const value = `sk-ant-oat01-${crypto.randomBytes(24).toString("hex")}`; // secret-scan: fake
    await this.#call(base, token, "vault.item.put", { folderId: folder.id, name: "Stand-in AI", kind: "ai_subscription", fields: [{ key: "setup_token", value, secret: true }] });
    await this.#call(base, token, "providers.subscription_complete", { flowId });
  }

  async #messages(base: string, token: string, threadId: string): Promise<Json[]> {
    return (await this.#call(base, token, "chat.messages.list", { threadId, limit: 100 }))["messages"] as Json[];
  }
  /** Waits for an answer of the agent that holds these words: the stand-in says back what it was told. */
  async #answered(base: string, token: string, threadId: string, words: string): Promise<void> {
    const from = performance.now();
    const end = from + ANSWER_MS;
    let last: Json[] = [];
    while (performance.now() < end) {
      last = await this.#messages(base, token, threadId);
      if (last.some((m) => m["author"]?.kind === "agent" && String(m["body"]).includes(words))) {
        this.longest = Math.max(this.longest, performance.now() - from);
        return;
      }
      await wait(200);
    }
    throw new Error(`no answer to "${words}". The chat ends with: ${JSON.stringify(last.slice(-2).map((m) => [m["author"], m["body"]])).slice(0, 400)}`);
  }
  async #say(base: string, token: string, threadId: string, agentId: string, words: string): Promise<void> {
    await this.#call(base, token, "chat.post", { threadId, body: words, mentions: [{ kind: "agent", id: agentId }] });
    await this.#answered(base, token, threadId, words);
  }

  /** On a release: each of the two starts a chat with the agent everybody has and gets an answer. The owner names theirs. */
  async begin(base: string, release: string): Promise<void> {
    const first = this.made.length === 0;
    const tokens = await this.#tokens(base);
    const agentId = String(this.#witness["agents"]["mira"]["agentId"] ?? this.#witness["agents"]["mira"]);
    await Promise.all(
      PEOPLE.map(async (who) => {
        const token = tokens[who];
        if (first) await this.#connect(base, token);
        const { thread } = await this.#call(base, token, "chat.start", { kind: "chat", agentIds: [agentId] });
        const chat: OldChat = { who, release, threadId: String(thread.threadId), words: `${who} said this on ${release}` };
        await this.#say(base, token, chat.threadId, agentId, chat.words);
        if (who === "owner") {
          chat.name = `Named by hand on ${release}`;
          await this.#call(base, token, "threads.update", { threadId: chat.threadId, title: chat.name });
        }
        this.made.push(chat);
      }),
    );
    if (this.#main === null && !release.startsWith("v1.")) await this.#beginMain(base, tokens.owner);
  }
  /** The owner's main chat with their Assistant, which Home writes to. 1.0 had none. */
  async #beginMain(base: string, token: string): Promise<void> {
    const { agentId } = await this.#call(base, token, "agents.assistant_of", { personId: this.#witness["people"]["owner"]["personId"] });
    if (!agentId) throw new Error("the owner has no Assistant, so nothing can be said from Home");
    const { thread } = await this.#call(base, token, "threads.main", { agentId });
    this.#main = { agentId, threadId: thread.threadId };
    await this.#say(base, token, thread.threadId, agentId, "the owner said this in the main chat");
    this.#typed = await this.#call(base, token, "threads.update", { threadId: thread.threadId, title: TYPED }).then(
      () => true,
      (e: unknown) => {
        if (String(e).includes("It keeps the agent's name.")) return false;
        throw e;
      },
    );
  }

  /** On the newest version: every chat opens for its own person only, holds what was said, keeps its name and answers. Says what does not hold. */
  async goOn(base: string, time: string): Promise<string[]> {
    const faults: string[] = [];
    const tokens = await this.#tokens(base);
    const agentId = String(this.#witness["agents"]["mira"]["agentId"] ?? this.#witness["agents"]["mira"]);
    const one = async (c: OldChat): Promise<void> => {
      const [mine, other] = c.who === "owner" ? [tokens.owner, tokens.priya] : [tokens.priya, tokens.owner];
      const said = await this.#messages(base, mine, c.threadId);
      if (said.filter((m) => String(m["body"]).includes(c.words)).length < 2) throw new Error("what was said in it is gone");
      const { thread } = await this.#call(base, mine, "threads.get", { threadId: c.threadId });
      if (c.name !== undefined && thread.title !== c.name) throw new Error(`the name given by hand became "${thread.title}"`);
      if (await this.#messages(base, other, c.threadId).then((m) => m.length > 0, () => false)) throw new Error("somebody who is not in it can read it");
      await this.#say(base, mine, c.threadId, agentId, `${c.who} goes on ${time} after ${c.release}`);
    };
    // a person's chats one after another, the two people side by side
    await Promise.all(
      PEOPLE.map(async (who) => {
        for (const c of this.made.filter((m) => m.who === who))
          await one(c).catch((e: unknown) => faults.push(`the chat ${who} began on ${c.release}: ${(e as Error).message}`));
      }),
    );
    await this.#fromHome(base, tokens.owner, time).catch((e: unknown) => faults.push(`from Home: ${(e as Error).message}`));
    return faults;
  }
  /** Words from Home go on in the main chat, which has the agent's name. Asked for a clean start, the name typed on an older version stands on the line under the older talk: it was kept, not lost. */
  async #fromHome(base: string, token: string, time: string): Promise<void> {
    if (this.#main === null) throw new Error("no main chat was made on an older version, so this proves nothing");
    const words = `said from Home ${time}`;
    const r = await this.#call(base, token, "chat.to_assistant", { body: words });
    if (r["sent"] !== true || r["threadId"] !== this.#main.threadId) throw new Error(`the words did not reach the main chat: ${JSON.stringify(r).slice(0, 200)}`);
    await this.#answered(base, token, this.#main.threadId, words);
    const { thread } = await this.#call(base, token, "threads.get", { threadId: this.#main.threadId });
    if (thread.title === TYPED) throw new Error("the main chat still has the name typed on an older version, not the agent's");
    const fresh = `Start fresh. A new talk from Home ${time}`;
    const f = await this.#call(base, token, "chat.to_assistant", { body: fresh });
    if (f["sent"] !== true || f["threadId"] !== this.#main.threadId) throw new Error(`the clean start did not reach the main chat: ${JSON.stringify(f).slice(0, 200)}`);
    await this.#answered(base, token, this.#main.threadId, `A new talk from Home ${time}`);
    const all = await this.#messages(base, token, this.#main.threadId);
    if (!all.some((m) => m["author"]?.kind !== "agent" && String(m["body"]).includes(words))) throw new Error("the older talk is gone after a clean start");
    const lines = all.filter((m) => m["kind"] === "system").map((m) => String(m["body"]));
    if (!lines.some((l) => l.startsWith("Fresh context"))) throw new Error("a clean start put no line under the older talk");
    if (this.#typed && !lines.some((l) => l.includes(TYPED))) throw new Error("no line keeps the name of the older talk");
  }
}
