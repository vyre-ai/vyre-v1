// Mount for HOOKS_01 (lane l-hooks): ?view=lines shows the quiet lines a hook leaves in the chat (added, set for helpers, stopped something); ?view=tab shows the right pane on Hooks, grouped by where
// each hook comes from; ?view=helper shows a helper's own page with its hooks (From the lead, Inherited). Real components over the sample Spaces.
import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { View } from "react-native";
import { createThemeController } from "../../../ui/src/theme/index.ts";
import type { ThemeRoot } from "../../../ui/src/theme/index.ts";
import { Conversation } from "../../../apps/app/src/places/chats/conversation/Conversation.tsx";
import { createSample } from "../../../apps/app/src/places/chats/conversation/sample.ts";
import { ChatRightPane } from "../../../apps/app/src/places/chats/rightpane/ChatRightPane.tsx";
import { createSample as createPaneSample } from "../../../apps/app/src/places/chats/rightpane/sample.ts";
import { HelperChat } from "../../../apps/app/src/places/chats/helper/HelperChat.tsx";
import { createSample as createHelperSample } from "../../../apps/app/src/places/chats/helper/sample.ts";
import { HooksPage } from "../../../apps/app/src/console/pages/Hooks.tsx";
import { ConsoleDataProvider } from "../../../apps/app/src/console/shell/data.tsx";
import { createSampleConsole } from "../../../apps/app/src/console/shell/sample.ts";
import type { ConsoleData } from "../../../apps/app/src/console/shell/data.tsx";
import type { Message } from "../../../apps/app/src/places/chats/conversation/model.ts";

export const title = "Hooks";

/** The three ways a rule reads: made on a line that named everyone, made before that, and one that was too wide and no longer counts. */
const RULES = [
  { id: "alw_1", what: "sending an email to sara@acme.example", by: "usr_a", createdAt: 1 },
  { id: "alw_2", what: "sending an email to dana@fox.example", by: "usr_a", createdAt: 1, review: "check" },
  { id: "alw_3", what: "running a command", by: "usr_a", createdAt: 1, review: "off" },
];

interface RootLike {
  setAttribute(name: string, value: string): void;
  style: { setProperty(name: string, value: string): void; removeProperty(name: string): void };
}
type Doc = { documentElement?: RootLike };

export default function Mount(): ReactNode {
  const [q, setQ] = useState<URLSearchParams | null>(null);
  useEffect(() => {
    setQ(new URLSearchParams((globalThis as { location?: { search?: string } }).location?.search ?? ""));
  }, []);
  return q ? (
    <Page view={q.get("view") ?? "lines"} skin={q.get("skin") ?? "paper"} />
  ) : (
    <View testID="hooks-wait" style={{ flex: 1 }} />
  );
}

function Page({ view, skin }: { view: string; skin: string }): ReactNode {
  useMemo(() => {
    const root = (globalThis as { document?: Doc }).document?.documentElement;
    const themeRoot: ThemeRoot = {
      setAttribute: (n, v) => {
        root?.setAttribute(n, v);
      },
      setProperty: (n, v) => {
        root?.style.setProperty(n, v);
      },
      removeProperty: (n) => {
        root?.style.removeProperty(n);
      },
    };
    return createThemeController({
      personId: "ilian",
      spaceId: "nw",
      spaceSkin: { nw: skin },
      prefersDark: skin === "graphite",
      root: themeRoot,
      storage: null,
    });
  }, [skin]);
  const lines = useMemo(() => {
    const s = createSample("idle");
    const rows = (s.replica.rows("messages") as unknown as (Message & { id: string })[])
      .filter((m) => m.threadId === s.data.threadId)
      .sort((a, b) => a.threadSeq - b.threadSeq);
    // a short chat, so the hook lines and the reply fit above the composer
    s.replica.remove(
      "messages",
      rows.slice(2).map((r) => r.id),
    );
    let seq = rows[1]!.threadSeq,
      at = rows[1]!.createdAt;
    const quiet = (id: string, line: string, kind: string, extra: Record<string, unknown> = {}): Message => {
      seq += 1;
      at += 60_000;
      return {
        messageId: id,
        threadId: s.data.threadId,
        threadSeq: seq,
        author: { kind: "agent", id: "agt_intake" },
        kind: "quiet",
        body: line,
        depth: 0,
        attachments: [],
        reactions: [],
        createdAt: at,
        blocks: [
          {
            type: "hook",
            v: 1,
            id: `blk_${id}`,
            state: "done",
            traceId: "tr",
            data: {
              threadId: s.data.threadId,
              kind,
              line,
              hookId: "hok_chat",
              scope: "chat",
              by: "agt_intake",
              byKind: "agent",
              ...extra,
            },
          },
        ],
      } as unknown as Message;
    };
    const made = [
      quiet(
        "msg_hook1",
        "Intake added a hook in this chat: before any email, check the address is in Contacts",
        "added",
      ),
      quiet(
        "msg_hook2",
        "Intake set a hook for its helpers: before a helper opens a link, only open links from the quotes you were sent",
        "added",
        { hookId: "hok_run", scope: "run" },
      ),
      quiet("msg_hook3", "A hook stopped this: the address isn't in Contacts", "blocked", {
        reason: "the address isn't in Contacts",
        tool: "mail_send",
        subject: "sending an email to orders@harborsupply.example",
        ...(view === "answered" ? { resolved: "denied" } : {}),
        agentId: "agt_intake",
        next: [
          { label: "Add Harbor Supply to Contacts", ask: "Please add Harbor Supply to Contacts, then send the email" },
          { label: "Send once without adding", ask: "Send it once without adding them, I will check it myself" },
        ],
      }),
      {
        messageId: "msg_hook4",
        threadId: s.data.threadId,
        threadSeq: seq + 1,
        author: { kind: "agent", id: "agt_intake" },
        kind: "agent",
        body: "I did not send it. Harbor Supply's address is not in Contacts yet.",
        depth: 0,
        attachments: [],
        reactions: [],
        pinned: false,
        createdAt: at + 5_000,
        blocks: [],
      } as unknown as Message,
    ];
    s.replica.put(
      "messages",
      made.map((m) => ({ id: m.messageId, ...m })),
    );
    // the stop line asks which hooks the person may change (hooks.list): here they may change them all, so it offers Allow, Always allow and Deny
    const call = async (cap: string, input: unknown): Promise<unknown> =>
      cap === "hooks.list"
        ? { hooks: [{ id: "hok_chat", canChange: true }], agentHooks: true }
        : s.data.call(cap, input);
    return { ...s.data, call, nav: { ...s.data.nav, openHooks: () => undefined } };
  }, []);
  const pane = useMemo(() => createPaneSample("northwind", { hooks: true, admin: false }), []);
  const rules = useMemo(() => {
    const s = createPaneSample("northwind", { hooks: true, admin: true });
    const chat = (s.replica.rows("hooks") as unknown as Array<{ id: string }>).find((h) => h.id === "hok_chat")!;
    s.replica.put("hooks", [{ ...chat, allowed: RULES }] as never);
    return s;
  }, []);
  const consoleData = useMemo((): ConsoleData => {
    const base = createSampleConsole().data;
    const hook = {
      id: "hok_space",
      scope: "space",
      event: "tool.before",
      kind: "check",
      matcher: "",
      line: "Before anything leaves Vyre, check the address is in Contacts",
      paused: false,
      madeBy: "usr_a",
      madeByKind: "admin",
      helpers: false,
      timeoutSec: 10,
      createdAt: 1,
      updatedAt: 1,
      spec: { instruction: "Is the address in Contacts?" },
      mine: false,
      canChange: true,
      allowed: RULES,
    };
    const answer = (cap: string): unknown =>
      cap === "hooks.list"
        ? { hooks: [hook], agentHooks: true }
        : cap === "hooks.policy.get"
          ? { agentHooks: true }
          : cap === "hooks.runs.list"
            ? { runs: [] }
            : { agents: [] };
    const seen = new Map<string, unknown>();
    const capQuery = (cap: string): unknown => {
      if (!seen.has(cap)) seen.set(cap, { status: "ready", data: answer(cap) });
      return { subscribe: () => () => undefined, getSnapshot: () => seen.get(cap) };
    };
    return {
      ...base,
      call: (async (cap: string) => answer(cap)) as never,
      screens: { ...base.screens, capQuery } as never,
    };
  }, []);
  const helper = useMemo(() => createHelperSample("done", { hooks: true }), []);
  if (view === "console")
    return (
      <View testID="hooks-mount" style={{ flex: 1, padding: 24, backgroundColor: "var(--win)" as string }}>
        <ConsoleDataProvider value={consoleData}>
          <HooksPage />
        </ConsoleDataProvider>
      </View>
    );
  if (view === "tab" || view === "rules")
    return (
      <View testID="hooks-mount" style={{ flex: 1, flexDirection: "row" }}>
        <View style={{ flex: 1 }} />
        <ChatRightPane
          data={(view === "rules" ? rules : pane).data}
          open
          onToggle={() => undefined}
          tab="hooks"
          hookSel="hok_chat"
          window={{ start: 0, end: 500 }}
        />
      </View>
    );
  if (view === "helper")
    return (
      <View testID="hooks-mount" style={{ flex: 1, backgroundColor: "var(--win)" as string }}>
        <HelperChat data={{ ...helper.data, nav: { ...helper.data.nav, openHooks: () => undefined } }} />
      </View>
    );
  return (
    <View testID="hooks-mount" style={{ flex: 1, backgroundColor: "var(--win)" as string }}>
      <Conversation data={lines} />
    </View>
  );
}
