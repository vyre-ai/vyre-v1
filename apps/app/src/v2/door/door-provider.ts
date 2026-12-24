// The data the door and the claim page get on /v2 before anyone is signed in. There is no Space runtime yet, so the host answers the start surface itself, with the app's own flows:
// the sign-in options the Space publishes, the password sign-in (shell/session passwordSignIn, with its second step), GitHub, and the owner claim (claim/claim-web.ts). Nothing here makes a
// check of its own, and nothing typed is kept: a password and a code go straight into the flow that was handed in.
import { DataError, NotAvailableError } from "../../../../../ui/src/v2/provider/types.ts";
import type { CallEntry, DataProvider, GapEntry } from "../../../../../ui/src/v2/provider/types.ts";

export interface DoorOptions {
  name: string;
  password?: boolean;
  github?: boolean;
  unclaimed?: boolean;
  /** A setup link's fingerprint, to compare with the one the server printed. */
  code?: string;
  /** The names of the Space's single sign-on providers. */
  sso?: string[];
  /** A lost password or second step can be recovered from here. */
  recover?: boolean;
  /** There is a list of Spaces to go back to. */
  back?: boolean;
  /** The username this device last signed in with. */
  user?: string;
  /** Why the person is at this page (signed out, a sign-in that did not work). */
  line?: string;
  /** The server's key code, for a first visit to check. */
  check?: string;
}

export interface DoorHandlers {
  /** What the Space says it offers; null when it did not answer. */
  options(): Promise<DoorOptions | null>;
  /** The app's password sign-in. Resolves "second_factor_required" when a code is owed; rejects with whatever the flow throws (said by `say`). */
  signIn?(v: { username: string; password: string; code?: string }): Promise<"ok" | "second_factor_required">;
  /** Sends the browser to the Space's GitHub sign-in. */
  github?(): void;
  sso?(title: string): void;
  recover?(): void;
  back?(): void;
  /** The owner claim: makes the keys and the recovery code, claims, signs in. Answers with the code to show once. */
  claim?(v: { name: string; username: string; password: string; spaceName?: string }): Promise<{ recoveryCode: string }>;
  /** The person kept the recovery code: go on into the Space. */
  claimDone?(): void;
  /** Puts text on the clipboard. */
  copy?(text: string): Promise<void>;
  /** A thrown error as the plain line the person reads. */
  say(e: unknown): string;
}

const input = (i: unknown): Record<string, unknown> => (i && typeof i === "object" ? (i as Record<string, unknown>) : {});

export function createDoorProvider(h: DoorHandlers): DataProvider {
  const log: CallEntry[] = [];
  const gap = new Map<string, GapEntry>();
  const lack = (kind: GapEntry["kind"], name: string): void => {
    const k = `${kind}:${name}`;
    const g = gap.get(k) ?? { name, kind, count: 0 };
    g.count++;
    gap.set(k, g);
  };
  const refuse = (e: unknown): never => {
    throw new DataError(h.say(e), undefined, undefined, e);
  };
  const get = async (q: string): Promise<unknown> => {
    log.push({ kind: "get", name: q, input: undefined, sample: false });
    if (q === "start.options") return h.options();
    lack("get", q);
    return null;
  };
  return {
    get,
    watch(q, _i, on) {
      let live = true;
      void get(q).then((v) => { if (live) on(v); }, () => undefined);
      return () => { live = false; };
    },
    async act(a, i) {
      // the call log holds the name only: what was typed is never kept
      log.push({ kind: "act", name: a, input: undefined, sample: false });
      const x = input(i);
      if (a === "start.sign-in") {
        if (x["via"] === "password" && h.signIn) {
          try {
            return (await h.signIn({ username: String(x["username"] ?? ""), password: String(x["password"] ?? ""), ...(x["code"] ? { code: String(x["code"]) } : {}) })) === "second_factor_required"
              ? { second: true }
              : { ok: true };
          } catch (e) {
            return refuse(e);
          }
        }
        if (x["via"] === "GitHub" && h.github) {
          h.github();
          return { ok: true };
        }
      } else if (a === "start.sso" && h.sso) {
        h.sso(String(x["title"] ?? ""));
        return { ok: true };
      } else if (a === "start.recover" && h.recover) {
        h.recover();
        return { ok: true };
      } else if (a === "start.back" && h.back) {
        h.back();
        return { ok: true };
      } else if (a === "start.claim" && h.claim) {
        try {
          return await h.claim({ name: String(x["name"] ?? ""), username: String(x["username"] ?? ""), password: String(x["password"] ?? ""), ...(x["spaceName"] ? { spaceName: String(x["spaceName"]) } : {}) });
        } catch (e) {
          return refuse(e);
        }
      } else if (a === "start.claim-done" && h.claimDone) {
        h.claimDone();
        return { ok: true };
      } else if (a === "start.clipboard" && h.copy) {
        await h.copy(String(x["text"] ?? ""));
        return { ok: true };
      } else if (a.startsWith("start.") && ["start.state", "start.door", "start.in", "start.who", "start.say"].includes(a)) {
        return { ok: true }; // what the shell hears about; nothing to do before there is a Space
      }
      lack("act", a);
      throw new NotAvailableError(a);
    },
    stream(name, _i, on) {
      lack("stream", name);
      on.state("unavailable");
      return { send: () => undefined, close: () => undefined };
    },
    gaps: () => [...gap.values()],
    calls: () => [...log],
    errors: () => [],
  };
}
