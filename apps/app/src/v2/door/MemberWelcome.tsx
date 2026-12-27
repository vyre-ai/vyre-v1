// The welcome for somebody who is signed in already and has no agent, or stopped half way: it opens on the face step or where they stopped, over the shell's place, and the shell comes back
// when it is done. The shell is drawn at once and only gives way once the server has answered, so nobody else waits for the question.
import { createElement, useEffect, useState } from "react";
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

export function MemberWelcome({ reg, onReady, children }: { reg: Registry; onReady?: (() => void) | undefined; children: ReactElement }): ReactElement {
  const rt = useOptionalShellRuntime();
  // a guest makes no agent, and neither does a person whose roles do not let them: both would be held on a page that can only say no
  const may = !!rt && !rt.me.guest && rt.permissions?.has("agents.create") === true && reg.has("welcome");
  const [env, setEnv] = useState<Env | null>(null);
  useEffect(() => {
    if (!rt || !may) return undefined;
    let gone = false;
    rt.call("agents.assistant_of", { personId: rt.me.id }).then(
      (answer) => {
        if (gone || !answer) return;
        const has = !!(answer as { agentId?: unknown }).agentId;
        const note = halfWay(rt);
        // the page asks for the welcome's file up front until this is set (host/src/routes/app-hints.ts)
        if (has) browserStore()?.setItem("vyre.has-agent", "1");
        // with no agent there is nothing to go on with: whatever a note names is gone. The steps are those of somebody just invited, so what they do is asked, or what Memory says is shown
        if (!has) setEnv(memberEnv(rt, { at: "face", facts: { how: "invited", name: rt.me.name } }));
        else if (note) setEnv(memberEnv(rt, note));
      },
      () => undefined, // a lost line or an older server: the shell is the right place
    );
    return () => {
      gone = true;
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
