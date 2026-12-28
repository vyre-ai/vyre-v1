// "Catch me up" (rc.9 flow 3): one line at the top of a thread with things you have not read: who wrote, what was decided, what was made into a task, and who @named you. It reads the server's
// plain summary (chat.catch_up) as the chat opens, and goes away with one tap. Nothing here calls a model.
// An open chat is read: the summary is taken first, then the read cursor moves, and it follows each new message for as long as the chat is on screen in a window that is showing.
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { StyleSheet, Text, View } from "react-native";
import { TextButton } from "./parts.tsx";
import { useConversationData } from "./data.tsx";
import { mentionsIn } from "./model.ts";

export interface CatchUp {
  unread: number;
  firstMessageId: string | null;
  people: { id: string; count: number }[];
  tasks: { messageId: string; title: string }[];
  decisions: { messageId: string; text: string }[];
  at: { messageId: string; author: string; text: string }[];
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`;

/** The one line: "Maya and 1 other wrote. 2 decisions, 1 task, and you're mentioned." Message counts only when there is nothing else to say. Empty when there is nothing to catch up on. */
export function catchUpLine(
  c: CatchUp,
  nameOf: (id: string) => string,
  mine: number,
  o: { meId?: string; meName?: string; kindOf?: (id: string) => "person" | "agent" } = {},
): string {
  // A person is never told they wrote: their own messages are not news, whatever name the server counted them under
  if (o.meId !== undefined) {
    const others = c.people.filter(
      (p) => p.id !== o.meId && (o.meName === undefined || o.meName === "" || nameOf(p.id) !== o.meName),
    );
    if (others.length === 0) return "";
    c = { ...c, people: others, unread: others.reduce((n, p) => n + p.count, 0) };
  }
  if (c.unread < 2) return "";
  const first = c.people[0];
  if (!first) return `${c.unread} new messages.`;
  const rest = c.people.length - 1;
  // a person goes by their first name; an agent's name is one name
  const who = o.kindOf?.(first.id) === "agent" ? nameOf(first.id) : nameOf(first.id).split(" ")[0]!;
  const parts = [
    `${rest === 0 ? who : `${who} and ${plural(rest, "other", "others")}`} ${o.kindOf?.(first.id) === "agent" ? "replied" : "wrote"}.`,
  ];
  const work: string[] = [];
  if (c.decisions.length > 0) work.push(plural(c.decisions.length, "decision", "decisions"));
  if (c.tasks.length > 0) work.push(plural(c.tasks.length, "task", "tasks"));
  if (mine > 0) work.push("you're mentioned");
  const cap = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);
  if (work.length > 0)
    parts.push(
      cap(
        `${work.length > 1 ? `${work.slice(0, -1).join(", ")}${work.length > 2 ? "," : ""} and ${work[work.length - 1]}` : work[0]}.`,
      ),
    );
  return parts.join(" ");
}

/**
 * One line at a time. A chat and a thread open beside it each read their own summary, and the same words ("Dex and 1 other replied") would show twice at once. The line that was claimed last is the one
 * the person is looking at (they just opened it), so the others stay quiet while it is there; closing it, or its chat, gives the line back.
 */
const owner = { id: "", on: new Set<() => void>() };
const claim = (id: string): void => {
  if (owner.id === id) return;
  owner.id = id;
  owner.on.forEach((f) => f());
};
const release = (id: string): void => {
  if (owner.id !== id) return;
  owner.id = "";
  owner.on.forEach((f) => f());
};
const watch = (f: () => void): (() => void) => {
  owner.on.add(f);
  return () => owner.on.delete(f);
};

/** Is the page in front of the person? Anything without a document (a test, native) counts as showing. */
const showing = (): boolean =>
  (globalThis as { document?: { visibilityState?: string } }).document?.visibilityState !== "hidden";

export function CatchUpLine({
  onJump,
  onSince,
  newest,
  newestSeq,
  credit,
}: {
  onJump: (messageId: string) => void;
  /** where the person had read to when the chat opened (a long session folds what came after it) */ onSince?: (
    since: number,
  ) => void;
  /** the last message on screen: a new one moves the read cursor again */ newest: string;
  /** the sequence number of that last message: the read mark goes no further than it */ newestSeq?: number;
  /** an agent that wrote here for its person goes by "<Person> (Agent)", never its own name (lane l-agentdm) */ credit?: (
    id: string,
  ) => string | undefined;
}): ReactElement | null {
  const data = useConversationData();
  const [c, setC] = useState<CatchUp | null>(null);
  const read = useRef({ opened: false, marked: "", newest, newestSeq: 0, claimedFor: "", claim: false });
  read.current.newest = newest;
  read.current.newestSeq = newestSeq ?? 0;
  const mark = useRef((): void => undefined);
  mark.current = (): void => {
    const r = read.current;
    if (!r.opened || !showing() || r.marked === r.newest) return;
    const was = r.marked;
    r.marked = r.newest;
    const input = r.newestSeq > 0 ? { threadId: data.threadId, upto: r.newestSeq } : { threadId: data.threadId };
    Promise.resolve(data.call("threads.mark_read", input)).catch(() => {
      r.marked = was;
    });
  };
  useEffect(() => {
    let live = true;
    const r = read.current;
    if (r.claimedFor !== data.threadId) {
      r.claimedFor = data.threadId;
      r.claim = data.claimOpenedRead?.(data.threadId, r.newestSeq > 0 ? r.newestSeq : undefined) === true;
    }
    r.opened = false;
    r.marked = r.claim ? r.newest : "";
    setC(null);
    const opened = (): void => {
      if (live) {
        read.current.opened = true;
        mark.current();
      }
    };
    Promise.resolve(data.call("chat.catch_up", { threadId: data.threadId })).then((r) => {
      if (live) {
        setC(r as CatchUp);
        const since = (r as { since?: unknown }).since;
        if (typeof since === "number") onSince?.(since);
      }
      opened();
    }, opened);
    return () => {
      live = false;
    };
  }, [data.threadId]); // eslint-disable-line react-hooks/exhaustive-deps -- once per chat, not per render of its data
  useEffect(() => {
    mark.current();
  }, [newest]);
  useEffect(() => {
    const page = (
      globalThis as {
        document?: {
          addEventListener?(t: string, l: () => void): void;
          removeEventListener?(t: string, l: () => void): void;
        };
      }
    ).document;
    const back = (): void => {
      mark.current();
    };
    page?.addEventListener?.("visibilitychange", back);
    return () => {
      page?.removeEventListener?.("visibilitychange", back);
    };
  }, []);
  const me = [{ kind: "person" as const, id: data.me.id, name: data.me.name }];
  const mine = c ? c.at.filter((m) => m.author !== data.me.id && mentionsIn(m.text, me).length > 0).length : 0;
  const line = c
    ? catchUpLine(c, (id) => credit?.(id) ?? data.nameOf(id), mine, {
        meId: data.me.id,
        meName: data.me.name,
        kindOf: data.kindOf,
      })
    : "";
  const own = data.threadId;
  const holder = useSyncExternalStore(
    watch,
    () => owner.id,
    () => owner.id,
  );
  useEffect(() => {
    if (line !== "") claim(own);
    return () => release(own);
  }, [line, own]);
  if (!c || line === "" || (holder !== "" && holder !== own)) return null;
  return (
    <View testID="catch-up" accessibilityRole="summary" style={s.box}>
      <Text testID="catch-up-line" style={s.text}>
        {line}
      </Text>
      {c.firstMessageId ? (
        <TextButton link label="Jump to first" testID="catch-up-jump" onPress={() => onJump(c.firstMessageId!)} />
      ) : null}
      <TextButton
        link
        label="Got it"
        testID="catch-up-done"
        onPress={() => {
          claim("\0done"); // dismissed where the person looks: the same words do not come back in the chat beside it
          setC(null);
        }}
      />
    </View>
  );
}

const s = StyleSheet.create({
  box: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: "var(--line)" as string,
    backgroundColor: "var(--win)" as string,
  },
  text: { flexShrink: 1, fontSize: 13, color: "var(--ink-2)" as string },
});
