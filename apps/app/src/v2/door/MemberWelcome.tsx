// The welcome for somebody who is signed in already and has no agent, or stopped half way: it opens on the face step or where they stopped, over the shell's place, and the shell comes back
// when it is done. The shell is drawn at once and only gives way once the server has answered, so nobody else waits for the question.
import { createElement, useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { createCopy } from "../../../../../ui/src/v2/copy.ts";
import type { Registry } from "../../../../../ui/src/v2/registry.ts";
import type { Env, Saved } from "../../../../../ui/src/v2/welcome/types.ts";
import { useOptionalShellRuntime } from "../../shell/providers/runtime.tsx";
import type { ShellRuntime } from "../../shell/providers/runtime.tsx";
import { chooseLook } from "../../shell/providers/look-mode.ts";
import { browserStore, spaceAddress } from "../../shell/session/stored.ts";
import { V2Surface } from "../V2Surface.tsx";
import { oldChats } from "./old-chats.ts";
import { createWelcomeEnv } from "./welcome-env.ts";

const copyText = createCopy();

const noteKey = (rt: ShellRuntime): string => `vyre.welcome.member.${rt.space.id}.${rt.me.id}`;

/** Where this person stopped on this device, if they are half way. A damaged note, or a finished one, is none. */
function halfWay(rt: ShellRuntime): Saved | null {
  try {
    const note = JSON.parse(browserStore()?.getItem(noteKey(rt)) ?? "null") as Saved | null;
    return note && typeof note.at === "string" && note.at !== "home" ? note : null;
  } catch {
    return null;
  }
}

function memberEnv(rt: ShellRuntime, from: Saved): Env {
  const store = browserStore() as Parameters<typeof createWelcomeEnv>[0]["store"];
  const env = createWelcomeEnv({
    spaceId: rt.space.id,
    address: rt.baseUrl ?? spaceAddress() ?? "",
    store,
    token: () => "this session",
    caller: () => (cap, input) => rt.call(cap, input as Record<string, unknown>),
    forget: () => undefined,
    reload: () => (globalThis as { location?: { reload(): void } }).location?.reload(),
    claim: async () => undefined,
    signIn: async () => "ok",
    copy: copyText,
    chats: oldChats(store, rt.space.id, () => rt.me.id),
  });
  // its own note, by person: the claim's note is the Space's, and two people may use one device
  return { ...env, saved: async () => from, save: async (s) => void store?.setItem(noteKey(rt), JSON.stringify(s)) };
}

/** Whether an AI this person can chat with is connected already, so nobody is asked for it twice. Not known counts as no: the step then asks. */
async function hasAi(rt: ShellRuntime): Promise<boolean> {
  try {
    const out = (await rt.call("engine.accounts.list", { place: "chat" })) as { accounts?: { status?: string; usable?: boolean }[] } | null;
    return (out?.accounts ?? []).some((x) => (x.status === "ok" || x.status === "untested") && x.usable !== false);
  } catch {
    return false;
  }
}

export function MemberWelcome({ reg, onReady, children }: { reg: Registry; onReady?: (() => void) | undefined; children: ReactElement }): ReactElement {
  const rt = useOptionalShellRuntime();
  // a guest makes no agent, and neither does a person whose roles do not let them: both would be held on a page that can only say no
  const may = !!rt && !rt.me.guest && rt.permissions?.has("agents.create") === true && reg.has("welcome");
  const [env, setEnv] = useState<Env | null>(null);
  const showing = useRef(false);
  showing.current = env !== null;
  useEffect(() => {
    if (!rt || !may) return undefined;
    let gone = false;
    let asking = false;
    /** `opened` is false when the person comes back to a page that was open: their agent may have gone meanwhile (a fresh start). A first start under way stays as it is. */
    const ask = async (opened: boolean): Promise<void> => {
      if (asking || (showing.current && !opened)) return;
      asking = true;
      try {
        const answer = (await rt.call("agents.assistant_of", { personId: rt.me.id })) as { agentId?: unknown } | null;
        if (gone || !answer) return;
        if (answer.agentId) {
          // the page asks for the welcome's file up front until this is set (host/src/routes/app-hints.ts)
          browserStore()?.setItem("vyre.has-agent", "1");
          const note = opened ? halfWay(rt) : null;
          if (note) setEnv(memberEnv(rt, note));
          return;
        }
        const awake = await hasAi(rt);
        // with no agent there is nothing to go on with: whatever a note names is gone. The steps are those of somebody just invited, so what they do is asked, or what Memory says is shown
        if (!gone) setEnv(memberEnv(rt, { at: "face", facts: { how: "invited", name: rt.me.name, ...(awake ? { awake } : {}) } }));
      } catch {
        return; // a lost line or an older server: the shell is the right place
      } finally {
        asking = false;
      }
    };
    void ask(true);
    const page = (globalThis as { document?: Document }).document;
    const back = (): void => {
      if (page?.visibilityState !== "hidden") void ask(false);
    };
    page?.addEventListener?.("visibilitychange", back);
    globalThis.addEventListener?.("focus", back);
    return () => {
      gone = true;
      page?.removeEventListener?.("visibilitychange", back);
      globalThis.removeEventListener?.("focus", back);
    };
  }, [rt?.space.id, rt?.me.id, may]);
  if (!env) return children;
  return createElement(V2Surface, {
    name: "welcome",
    registry: reg,
    welcome: env,
    onAction: (a) => {
      if (a.type === "welcome-done") setEnv(null);
      // signed in, so the light and dark button is this person's own choice, as in the menu under their picture
      else if (rt && a.type === "theme" && (a.theme === "light" || a.theme === "dark")) void chooseLook(rt, a.theme);
    },
    onOpen: () => undefined,
    ...(onReady ? { onReady } : {}),
  });
}
