// Claude signed in by Claude Code itself (ticket 732). The server runs `claude auth login`, shows the person the link it prints, and writes the code they paste back to it. Claude Code saves its own
// sign-in file in the person`s folder; nothing here opens it. The code is never logged or kept, and nothing of the server`s environment goes to the program but what reaches the network.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { CLAUDE_STORE_ENV, hasSigninFile, openSigninFolder, removeSigninFolder, signinFolder } from "../../../lib/claude-signin.ts";
import { claudeIdentity } from "./signin-identity.ts";
import type { SigninIdentity } from "./signin-identity.ts";

/** `ends`: when Claude says this sign-in ends and the person has to sign in again; use and renewal do not move it. */
export type ClaudeCliDone = { state: "done"; identity?: SigninIdentity; ends?: number } | { state: "failed"; message: string; again?: true };
export interface ClaudeCliFlow {
  url: string;
  finish(pasted: string): Promise<ClaudeCliDone>;
  abandon(): void;
}
export interface ClaudeCliSignin {
  start(person: string): Promise<ClaudeCliFlow>;
  signedIn(person: string): boolean;
  signOut(person: string): Promise<void>;
}

/** The only hosts a Claude sign-in link may be on, compared whole. */
const LINK_HOSTS: readonly string[] = ["claude.ai", "claude.com", "platform.claude.com"];
const PASS = ["PATH", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy", "no_proxy", "NODE_EXTRA_CA_CERTS"];
const START_AGAIN = "Claude did not accept that code. It may have expired. Start again.";

const linkIn = (text: string): string | null => {
  for (const m of text.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").matchAll(/https?:\/\/[^\s"<>]+(?=\s)/g)) {
    if (!URL.canParse(m[0])) continue;
    const u = new URL(m[0]);
    if (u.protocol === "https:" && !u.username && !u.password && !u.port && LINK_HOSTS.includes(u.hostname)) return m[0];
  }
  return null;
};

export function createClaudeCliSignin(deps: { root: string; program: () => string; linkWaitMs?: number; finishWaitMs?: number }): ClaudeCliSignin {
  const open = new Map<string, () => void>();

  const run = (args: readonly string[], home: string, folder: string) => {
    const env: Record<string, string> = { HOME: home, CLAUDE_CONFIG_DIR: home, [CLAUDE_STORE_ENV]: folder, NO_COLOR: "1", BROWSER: "/bin/false" };
    for (const k of PASS) {
      const v = process.env[k];
      if (v !== undefined) env[k] = v;
    }
    const child = spawn(deps.program(), [...args], { env, cwd: home, stdio: ["pipe", "pipe", "pipe"] });
    let text = "";
    const read = (d: Buffer): void => {
      text = (text + d.toString("utf8")).slice(-16_000);
    };
    child.stdout.on("data", read);
    child.stderr.on("data", read);
    child.stdin.on("error", () => {
      /* the program ended first: its exit code says so */
    });
    const exit = new Promise<number>((resolve) => {
      child.on("error", () => resolve(127));
      child.on("close", (code) => resolve(code ?? 1));
    });
    return { child, exit, said: () => text };
  };
  const within = async <T>(p: Promise<T>, ms: number): Promise<T | null> => {
    let timer: NodeJS.Timeout | undefined;
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => resolve(null), ms);
    });
    try {
      return await Promise.race([p, late]);
    } finally {
      clearTimeout(timer);
    }
  };
  const scratch = (): string => fs.mkdtempSync(path.join(os.tmpdir(), "vyre-claude-"));

  async function identity(home: string, folder: string): Promise<{ identity?: SigninIdentity; ends?: number }> {
    const s = run(["auth", "status", "--json"], home, folder);
    s.child.stdin.end();
    if ((await within(s.exit, 20_000)) === null) s.child.kill("SIGKILL");
    try {
      const j = JSON.parse(s.said().slice(s.said().indexOf("{"))) as Record<string, unknown>;
      const who = claudeIdentity({ account: { email_address: j["email"] }, organization: { uuid: j["orgId"], name: j["orgName"] } });
      const ends = Date.parse(String(j["loginExpiresAt"]));
      return { ...(who ? { identity: who } : {}), ...(Number.isFinite(ends) ? { ends } : {}) };
    } catch {
      return {};
    }
  }

  return {
    async start(person) {
      // one sign-in at a time for a person: two would write one folder
      open.get(person)?.();
      const folder = openSigninFolder(deps.root, person);
      const home = scratch();
      const login = run(["auth", "login"], home, folder);
      let over = false;
      const abandon = (): void => {
        if (over) return;
        over = true;
        clearTimeout(expiry);
        login.child.kill("SIGKILL");
        fs.rmSync(home, { recursive: true, force: true });
        if (open.get(person) === abandon) open.delete(person);
      };
      const expiry = setTimeout(() => abandon(), 15 * 60_000);
      expiry.unref();
      open.set(person, abandon);

      const found = new Promise<string | null>((resolve) => {
        const look = (): void => {
          const u = linkIn(login.said());
          if (u) resolve(u);
        };
        login.child.stdout.on("data", look);
        login.child.stderr.on("data", look);
        void login.exit.then(() => resolve(linkIn(`${login.said()}\n`)));
      });
      const url = await within(found, deps.linkWaitMs ?? 20_000);
      if (!url) {
        abandon();
        throw new Error("Claude did not start the sign-in. Try again in a minute.");
      }
      const state = new URL(url).searchParams.get("state");
      let finishing: Promise<ClaudeCliDone> | undefined;

      const write = async (code: string): Promise<ClaudeCliDone> => {
        login.child.stdin.write(`${code}\n`);
        const ended = await within(login.exit, deps.finishWaitMs ?? 60_000);
        if (ended !== 0 || !hasSigninFile(folder)) {
          abandon();
          return { state: "failed", message: START_AGAIN };
        }
        const said = await identity(home, folder);
        abandon();
        return { state: "done", ...said };
      };

      return {
        url,
        abandon,
        async finish(pasted) {
          if (finishing) return finishing;
          if (over) return { state: "failed", message: "That sign-in is over. Start again." };
          // the page shows the authorization code, a #, and the state: one line, nothing else
          const m = /^([A-Za-z0-9_.~%+=\/-]{6,512})(?:#([A-Za-z0-9_.~%+=\/-]{6,256}))?$/.exec(pasted.trim());
          if (!m) return { state: "failed", message: "That does not look like the code the page showed. Copy all of it, including the part after the #.", again: true };
          if (m[2] !== undefined && state !== null && m[2] !== state)
            return { state: "failed", message: "That code is from a different sign-in. Use the newest page.", again: true };
          finishing = write(m[0]);
          return finishing;
        },
      };
    },
    signedIn: (person) => hasSigninFile(signinFolder(deps.root, person)),
    async signOut(person) {
      open.get(person)?.();
      const folder = signinFolder(deps.root, person);
      if (hasSigninFile(folder)) {
        const home = scratch();
        try {
          const out = run(["auth", "logout"], home, folder);
          out.child.stdin.end();
          if ((await within(out.exit, 15_000)) === null) out.child.kill("SIGKILL");
        } finally {
          fs.rmSync(home, { recursive: true, force: true });
        }
      }
      removeSigninFolder(deps.root, person);
    },
  };
}
