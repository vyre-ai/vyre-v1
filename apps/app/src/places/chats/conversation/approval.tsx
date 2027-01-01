// The approval card of a chat (rc.8). A turn that parks on a hold (Ask mode before a change, or any mode before something leaves Vyre) leaves a turn_status "waiting" block with the hold's task.
// The card reads that task and answers it here: what the agent wants to do, a short excerpt, Allow and Deny. Deny asks for an optional reason that goes back to the agent. An answered card
// collapses to one line ("Allowed · edit Q4 pricing.docx"). The same task is in Needs you; answering in either place answers both: the card reads the task on every change in the Space, so it never offers a
// choice that is gone, and a press that was too late hears "Already decided.".
import { FOLD_LINES, fold, showAllLabel } from "../../../../../../lib/hold-fold.ts";
import { senderOf } from "../../../../../../lib/grants.ts";
import { hostWords } from "./host-words.ts";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { CARD_INSET, Card, CardActions, CardDeny, CardDone, CardHead } from "../../../../../../ui/src/Card/index.tsx";
import type { CapMap } from "../../../../../../generated/types.ts";
import { answeredPost } from "./answered.ts";
import type { ConversationData } from "./data.tsx";
import { Glyph } from "./parts.tsx";
import { collect } from "./model.ts";
import {
  askLine,
  askRows,
  denyNote,
  diffLines,
  doneLine,
  excerptLines,
  heldOf,
  outcomeOf,
  plainRows,
  sentLine,
  wantsLine,
} from "./approval-model.ts";
import type { DiffLine } from "./approval-model.ts";
import { Face } from "../needsyou/parts.tsx";
import { HeldCard } from "./held-card.tsx";
import { HoldNote } from "./hold-note.tsx";
import { MadeAgentDone } from "./made-agent.tsx";
import { madeByGate } from "../needsyou/model.ts";
import type { HeldEditor } from "./held-card.tsx";
import { webReadParts } from "../../../../../../lib/hold-words.ts";
import { planLine, repeatWords, type Later } from "../../../../../../lib/later-words.ts";
import {
  copyRows,
  fileRows,
  outwardOf,
  scheduleLine,
  verbOfChannel,
  whenWords,
} from "../../../../../../lib/outward.ts";
import type { Outward, Recipient } from "../../../../../../lib/outward.ts";
import { useFollow } from "./use-follow.ts";
import { useNow } from "../crew/strip.tsx";
import { useDueText } from "../../../../../../ui/src/Time/index.tsx";
import { DECIDED_LINE, isDecided } from "../../../shell/decided.ts";

type Task = CapMap["tasks.get"]["out"]["task"];
type Data = Pick<ConversationData, "call" | "nav" | "threadId" | "changes">;

/** The name of the file or record a step is about, for the line that says what it wants. Empty when it cannot be read. */
async function subjectOf(data: Data, cap: string, input: Record<string, unknown>): Promise<string | undefined> {
  // a message to a teammate names them: "Send this to Rhoda Kerr?" (lane l-agentdm)
  if (cap === "chat.message_person" && typeof input["to"] === "string") {
    try {
      return (
        (
          (await data.call("access.principals.get", { principal: { kind: "person", id: input["to"] } })) as {
            principal?: { name?: string };
          }
        ).principal?.name || undefined
      );
    } catch {
      return undefined;
    }
  }
  // a key being shared is named as whoever looks may read it: the stored words never carry a private key name
  const shared = input["resource"] as { type?: unknown; id?: unknown } | undefined;
  if (
    (cap === "access.share" || cap === "vault.share") &&
    shared?.type === "vault_item" &&
    typeof shared.id === "string"
  ) {
    try {
      const name = ((await data.call("vault.item.get", { itemId: shared.id })) as { item?: { name?: string } }).item
        ?.name;
      if (!name) return undefined;
      const to = input["subject"] as { kind?: unknown; id?: unknown } | undefined;
      const who =
        to?.kind === "person"
          ? (
              (await data.call("access.principals.get", { principal: { kind: "person", id: to.id as string } })) as {
                principal?: { name?: string };
              }
            ).principal?.name
          : undefined;
      return who ? `the key ${name} with ${who}` : `the key ${name}`;
    } catch {
      return undefined;
    }
  }
  const fileId = input["fileId"];
  if (cap.startsWith("files.") && typeof fileId === "string") {
    try {
      return ((await data.call("files.get", { fileId })) as CapMap["files.get"]["out"]).file.name;
    } catch {
      return undefined;
    }
  }
  return undefined;
}

/** 24-hour clock time of a moment, in a zone or the viewer's own. */
const clock = (at: number, timeZone?: string): string => {
  try {
    return new Date(at).toLocaleTimeString("en-GB", {
      hour: "numeric",
      minute: "2-digit",
      hour12: false,
      ...(timeZone ? { timeZone } : {}),
    });
  } catch {
    return new Date(at).toLocaleTimeString("en-GB", { hour: "numeric", minute: "2-digit", hour12: false });
  }
};

const PENDING_LINE = "Couldn't load where the key may go. Try again.";
const SAVE_FAILED_AFTER_RECORD = "Where the key may go is saved. Saving the key's approval failed. Try again.";
const DENIED_LINE = "You can't see this connection. Ask its owner to allow it.";
const CHANGED_LINE = "This changed since you looked. Check the list and press Allow again.";

/** On a card whose question changed while it was open: Allow is away until the person says they read the new one. */
export const CHANGED_OPEN_LINE = "This changed while you had it open. Read it again.";
export const READ_LABEL = "I have read it";
const RULE_LOST = "The rule was not kept";

const stable = (v: unknown): string =>
  JSON.stringify(v, (_k, x: unknown) =>
    x && typeof x === "object" && !Array.isArray(x)
      ? Object.fromEntries(Object.entries(x).sort(([a], [b]) => (a < b ? -1 : 1)))
      : x,
  );
/** All a held message says, as one text: what a person's own edit should come back as. */
const wordsOf = (t: Pick<Task, "blocks">, own?: { body: string; subject?: string }): string => {
  const h = heldOf(t.blocks);
  return stable([{ ...(h.outward ?? outwardOf(h.cap, h.input)), ...own, edited: true }, h.later ?? null]);
};

/** What follows "wants to …" on the card of a plan. */
const laterTail = (l: Later, say: (at: number) => string, now: number): string =>
  l.cron !== undefined ? `, ${repeatWords(l, now)}` : l.at !== undefined ? `, later (${say(l.at)})` : ", later";

export function ApprovalCard({
  taskId,
  agent,
  agentId,
  data,
  face,
  faceSeed,
  editor,
  othersLine,
  onOpenAgent,
}: {
  taskId: string;
  /** what a reader who may not see the request reads instead (lead, 12 Nov, H3): it waits for someone else, said plainly; without it they see nothing */ othersLine?: string;
  /** a helper's request wears the helper's own face: the id its face is drawn from */ faceSeed?: string;
  agent: string;
  agentId: string;
  data: Data;
  /** an agent asking for its person wears that person's face (lane l-agentdm) */ face?: string;
  /** the held card's editor, when a test or a screenshot puts its own in */ editor?: HeldEditor;
  /** opens an agent the person's yes made */ onOpenAgent?: (agentId: string) => void;
}): ReactElement | null {
  const due = useDueText();
  const now = useNow(false);
  const [task, setTask] = useState<Task | null | undefined>(undefined);
  const [subject, setSubject] = useState<string | undefined>(undefined);
  const [theirTz, setTheirTz] = useState<string | undefined>(undefined);
  /** For a held reply: the post it answers. */
  const [answered, setAnswered] = useState<string | null>(null);
  /** For an edit of a file that exists: what is taken out and put in, instead of the new text alone. */
  const [diff, setDiff] = useState<{ lines: DiffLine[]; more: number } | null>(null);
  const [denying, setDenying] = useState(false);
  /** The version whose folded text has been opened: only then is a yes offered, and new words are folded again. */
  const [openedFor, setOpenedFor] = useState<string | null>(null);
  /** The version the person has in front of them: the first one that was read whole, then only one they said they read (or wrote themselves). A yes is offered for this one alone. */
  const [readVersion, setReadVersion] = useState<string | null>(null);
  /** The version whose words were on the card first: words that take their place while the first reading is still on its way are not read. */
  const first = useRef<string | null>(null);
  /** The person's own edit on its way: its words, so the version it makes needs no second reading. */
  const mine = useRef<string | null>(null);
  const [ruleLost, setRuleLost] = useState(false);
  const [busy, setBusy] = useState(false);
  const [line, setLine] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<"allowed" | "denied" | null>(null);
  /** A held test read of a Vault key: what the server says it would send (the item and the host), never what the agent wrote. */
  const [keyRead, setKeyRead] = useState<{
    found: boolean;
    itemId?: string;
    handle?: string;
    name?: string;
    host?: string;
  } | null>(null);
  /** A held binding of a Vault key to a connector: the keys and every domain it would send them to, as the server reads them. */
  const [keyBind, setKeyBind] = useState<{
    found: boolean;
    items: { itemId: string; handle: string; name: string }[];
    hosts: string[];
  } | null>(null);
  /** A held set_secret's connection: the addresses its record does not allow yet, as they were when the card loaded. This list is what the card names and what Allow submits, never a later read. */
  const [pending, setPending] = useState<string[] | "failed" | "denied" | null>(null);
  const mounted = useRef(true);
  /** The version the name, the comparison and the keys on the card were read for; null before the first. */
  const described = useRef<string | null>(null);
  const reading = useRef(0);
  const landed = useRef(0);

  // the task on every change; what the held call touches once for each version of it
  /** The addresses a connection's record does not allow yet, as the server says them now: a list, null when nothing waits, "failed" when the answer could not be read. */
  const readPending = useCallback(
    async (connectionId: string): Promise<string[] | "failed" | "denied" | null> => {
      try {
        const r = (await data.call("connections.get", { connectionId })) as {
          connection?: { pendingHosts?: string[] };
        } | null;
        if (!r || typeof r !== "object" || !r.connection) return "failed";
        const p = r.connection.pendingHosts;
        return Array.isArray(p) && p.length > 0 ? p : null;
      } catch (e) {
        // an invisible or foreign connection is refused for good: a retry would be refused again
        const code =
          (e as { code?: unknown; error?: { code?: unknown } } | null)?.code ??
          (e as { error?: { code?: unknown } } | null)?.error?.code;
        return typeof code === "string" && /^(permission\.|validation\.not_found)/.test(code) ? "denied" : "failed";
      }
    },
    [data],
  );
  const load = useCallback(async (): Promise<void> => {
    const turn = ++reading.current;
    try {
      const t = ((await data.call("tasks.get", { taskId })) as CapMap["tasks.get"]["out"]).task;
      // an older answer that comes in after a newer one says nothing any more
      if (!mounted.current || turn < landed.current) return;
      landed.current = turn;
      const version = t.digest ?? "";
      // a new version is shown when all of it is read: until then the card keeps the old one whole, and an Allow on that is refused
      if (described.current === null) first.current ??= version;
      if (described.current === null || described.current === version) setTask(t);
      if (described.current === version) return;
      const h = heldOf(t.blocks);
      const s = await subjectOf(data, h.cap, h.input);
      // when it waits for a time, the recipient's own zone (what they set themselves) says what hour it is for them
      const who = (h.outward ?? outwardOf(h.cap, h.input))?.to.find((r) => r.kind === "person")?.id;
      const tz = who
        ? await Promise.resolve(data.call("settings.public_of", { personId: who })).then(
            (r) => (r as { timezone?: string }).timezone,
            () => undefined,
          )
        : undefined;
      const parent = h.cap === "forum.reply" && typeof h.input["postId"] === "string" ? await answeredPost(data, h.input["postId"]) : null;
      let d: { lines: DiffLine[]; more: number } | null = null;
      const next = (h.input["content"] as { text?: unknown } | undefined)?.text;
      if (h.cap === "files.write" && typeof next === "string" && typeof h.input["fileId"] === "string") {
        try {
          const cur = ((await data.call("files.read", { fileId: h.input["fileId"], as: "text" })) as { text?: string })
            .text;
          if (typeof cur === "string") d = diffLines(cur, next, Infinity);
        } catch {
          /* no current text: the new text is shown */
        }
      }
      const k =
        h.cap === "automations.try_read"
          ? await Promise.resolve(data.call("automations.key_hosts.pending", h.input)).then(
              (r) => r as { found: boolean; itemId?: string; handle?: string; name?: string; host?: string },
              () => ({ found: false }),
            )
          : null;
      const b =
        h.cap === "connections.create" || h.cap === "connections.set_secret"
          ? await Promise.resolve(data.call("automations.key_hosts.pending_bind", h.input)).then(
              (r) =>
                r as { found: boolean; items: { itemId: string; handle: string; name: string }[]; hosts: string[] },
              () => ({ found: false, items: [], hosts: [] }),
            )
          : null;
      const pend =
        h.cap === "connections.set_secret" && typeof h.input["connectionId"] === "string"
          ? await readPending(h.input["connectionId"])
          : null;
      if (mounted.current && turn === landed.current) {
        const own = mine.current !== null && mine.current === wordsOf(t);
        if (own) setReadVersion(version);
        else if (described.current === null) setReadVersion(first.current ?? version);
        described.current = version;
        setTask(t);
        setPending(pend);
        if (pend === "failed") setLine(PENDING_LINE);
        if (pend === "denied") setLine(DENIED_LINE);
        setSubject(s);
        setAnswered(parent);
        setDiff(d);
        setTheirTz(tz);
        setKeyRead(k);
        setKeyBind(b);
      }
    } catch {
      if (mounted.current) setTask((was) => was ?? null);
    }
  }, [data, taskId, readPending]);
  useEffect(() => {
    mounted.current = true;
    void load();
    return () => {
      mounted.current = false;
    };
  }, [load]);
  useFollow(
    data.changes,
    load,
    task === undefined || (task !== null && outcomeOf(task.state) === null && outcome === null),
  );

  if (task === null && othersLine)
    return (
      <Text
        testID={`approval-others-${taskId}`}
        style={{ fontSize: 13, color: "var(--ink-3)" as string, marginVertical: 4 }}
      >
        {othersLine}
      </Text>
    );
  if (task === undefined || task === null) return null;
  const held = heldOf(task.blocks);
  const version = task.digest ?? "";
  const open = openedFor === version;
  /** The words, the comparison and the keys on the card are read, and the person has had them in front of them. */
  const ready = readVersion === version;
  const changedOpen = readVersion !== null && !ready;
  const read = (): void => {
    setLine(null);
    setReadVersion(version);
  };
  /** An Allow says which version is on the card; the server refuses it when the question is another one by now. */
  const answerOf = (key: "approve" | "reject", note?: string) => ({
    taskId,
    action: key,
    ...(key === "approve" && task.digest !== undefined ? { digest: task.digest } : {}),
    ...(note !== undefined ? { note } : {}),
  });
  // a card with no capability behind it, no ask and no plain question has nothing for a button to do: it is drawn as the plain words it carries, never as an approval
  if (
    held.cap === "" &&
    !held.plain &&
    !held.what &&
    !held.outward &&
    outcome === null &&
    outcomeOf(task.state) === null
  )
    return (
      <Text
        testID={`approval-words-${taskId}`}
        style={{ fontSize: 13.5, color: "var(--ink-2)" as string, marginVertical: 4 }}
      >
        {task.summary ? `${task.title}. ${task.summary}` : task.title}
      </Text>
    );
  // a held message, email, text or post: the one held card (held-card.tsx). The Gate writes who, how, when and what into the hold; a hold parked before that is read from its input the same way.
  const ow: Outward | null = held.what || held.plain ? null : (held.outward ?? outwardOf(held.cap, held.input));
  if (ow) {
    const ended = outcome ?? outcomeOf(task.state);
    const ev = ow.event;
    const viewerTz = ((): string | undefined => {
      try {
        return Intl.DateTimeFormat().resolvedOptions().timeZone;
      } catch {
        return undefined;
      }
    })();
    const host = (u: string): string => u.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");
    const nameOf = (r: Recipient): string =>
      r.kind === "person" ? (r.name ?? subject ?? "a teammate") : r.kind === "thread" ? "this chat" : (r.address ?? "");
    const first = ow.to[0] ? nameOf(ow.to[0]) : "";
    const hhmm = new Date((task as { updatedAt?: number }).updatedAt ?? Date.now()).toLocaleTimeString([], {
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    const leaves = Number((task.workingNotes as Record<string, string> | undefined)?.["gate.leaves_at"] ?? 0);
    const only =
      !ev && ow.to.length === 1 && ow.to[0]!.kind !== "thread"
        ? (ow.to[0]!.id ?? ow.to[0]!.address ?? "").toLowerCase()
        : "";
    /** The rule is for this agent, this one recipient and this channel's act: nothing wider. Settings lists it and takes it back. */
    const always =
      only && held.act !== "pay" && !held.later
        ? async (): Promise<void> => {
            // the yes first: a refused one must leave no rule behind
            await answer("approve");
            await Promise.resolve(
              data.call("gate.allow.set", {
                act: held.act,
                target: only,
                agentId,
                recipient: true,
                // the rule holds for the mailbox or number this one leaves from, or the next send still asks
                ...(senderOf(held.input) ? { sender: senderOf(held.input) } : {}),
              }),
            ).catch(() => setRuleLost(true));
          }
        : undefined;
    const answer = (key: "approve" | "reject", note?: string): Promise<void> =>
      Promise.resolve(data.call("tasks.act", answerOf(key, note))).then(
        () => {
          setOutcome(key === "approve" ? "allowed" : "denied");
          // a yes may only have queued it: the task then says when it leaves
          if (key === "approve") void load();
        },
        (e: unknown) => {
          // refused is mostly behind the truth: decided already, or changed since. The card reads it again
          void load();
          throw isDecided(e) ? new Error(DECIDED_LINE) : e;
        },
      );
    return (
      <HeldCard
        testID={ended ? `approval-done-${taskId}` : `approval-${taskId}`}
        agent={agent}
        headFace={{ name: agent, seed: agentId, kind: "agent" }}
        to={
          ev ? [] : ow.to.map((r) => ({ name: nameOf(r), seed: r.id ?? r.address ?? agentId, kind: "person" as const }))
        }
        verb={verbOfChannel(ow, nameOf)}
        schedule={
          held.later
            ? planLine(held.later, ow.schedule, due, now, true)
            : scheduleLine(ow.schedule, {
                yours: (at) => clock(at),
                theirs: theirTz ? (at) => clock(at, theirTz) : null,
              })
        }
        subject={ow.subject}
        body={ow.body}
        markdown={ow.channel === "message" || ow.channel === "post"}
        {...(ow.channel === "email"
          ? {
              // the faces stop at six, so a longer list of recipients is written out too
              fields: [
                ...(ow.to.length > 6 ? [{ label: `To (${ow.to.length})`, text: ow.to.map(nameOf).join(", ") }] : []),
                ...copyRows(ow),
                ...fileRows(ow),
              ].map((r) => [r.label, r.text] as const),
            }
          : {})}
        {...(ev
          ? {
              subjectLabel: "Title",
              editSubject: true,
              fold: "Agenda",
              fieldMd: ["Where"],
              fields: [
                ["When", whenWords(ev, viewerTz) ?? "Not given"],
                ...(ev.where || ev.link
                  ? [
                      [
                        "Where",
                        [ev.where ?? "", ev.link ? `[${host(ev.link)}](${ev.link})` : ""].filter(Boolean).join(" · "),
                      ] as const,
                    ]
                  : []),
              ],
              invitees: ow.to.map((r) => ({
                name: r.name ?? r.address ?? "A guest",
                seed: r.address ?? r.id ?? agentId,
              })),
              inviteNote:
                ow.to.length === 0 ? "No guests" : ev.notify ? "They get an email invite" : "They are not emailed",
            }
          : {})}
        {...(always ? { alwaysLabel: `Always allow ${agent} to ${verbOfChannel(ow, nameOf)}`, onAlways: always } : {})}
        edited={Boolean(ow.edited)}
        state={ended === "allowed" ? "sent" : ended === "denied" ? "dropped" : "waiting"}
        waiting={!ready}
        {...(changedOpen ? { changed: { line: CHANGED_OPEN_LINE, label: READ_LABEL, onRead: read } } : {})}
        doneLine={
          (ended === "allowed"
            ? leaves > now
              ? `Allowed. Leaves ${due(leaves)}`
              : ev
                ? `${ev.notify ? "Invites sent" : "Added to the calendar"} · ${hhmm}`
                : `Sent${first ? ` to ${first}` : ""} · ${hhmm}`
            : "Not sent") + (ruleLost ? `. ${RULE_LOST}` : "")
        }
        editable={Boolean(held.holdId) && !ended}
        editSubject={Boolean(ev)}
        {...(editor ? { editor } : {})}
        onSend={() => answer("approve")}
        onDrop={(reason) => answer("reject", denyNote(reason))}
        onSave={async ({ body, subject }) => {
          if (!held.holdId) throw new Error("This cannot be edited.");
          const title = ev && subject !== undefined ? subject : undefined;
          // only on a version that was read: an edit of the words says nothing about a recipient that changed
          mine.current = ready ? wordsOf(task, { body, ...(title !== undefined ? { subject: title } : {}) }) : null;
          try {
            await data.call("gate.holds.revise", {
              holdId: held.holdId,
              taskId,
              body,
              ...(title !== undefined ? { title } : {}),
            });
          } catch (e) {
            mine.current = null;
            throw e;
          }
          // the edit is a lesson for the agent: the way the person changed what it wrote (memory's own path for corrections; where memory does not have it yet, nothing is lost)
          void Promise.resolve(
            data.call("memory.corrections.record", { agentId, how: "edit", was: ow.body, now: body }),
          ).catch(() => undefined);
          await load();
          mine.current = null;
        }}
      />
    );
  }
  // a change held only because the chat is in Ask first is a person's to always allow; any other act needs an admin, so the card does not offer it
  // a connector's test read that would send a Vault key to a host nobody approved: Always allow saves that host on the key (the Vault item page lists it and takes it back), then sends this one
  const keyApprove =
    held.cap === "automations.try_read" && keyRead?.found === true && keyRead.itemId && keyRead.host
      ? { itemId: keyRead.itemId, host: keyRead.host }
      : null;
  // a rule made from a plan's card would cover the step itself, now and ever after: not offered
  // nothing is ever always allowed for words on the Forum: each one is asked (guard, 27 Dec)
  const allowable = held.cap !== "forum.post" && held.cap !== "forum.reply" && !held.later && (held.act === "approve" || keyApprove !== null);
  const ended = outcome ?? outcomeOf(task.state);
  if (ended) {
    const made = ended === "allowed" && held.cap === "agents.create" && onOpenAgent ? String(held.input["name"] ?? "") : "";
    const done = {
      testID: `approval-done-${taskId}`,
      glyph: (
        <Glyph
          name={ended === "allowed" ? "check" : "x"}
          size={13}
          color={ended === "allowed" ? "var(--ok)" : "var(--ink-3)"}
        />
      ),
      text: (held.plain
            ? `${ended === "allowed" ? "You said yes" : "You said no"} · ${task.title}`
            : held.cap === "chat.message_person"
              ? sentLine(
                  ended,
                  subject,
                  (task.workingNotes as Record<string, string> | undefined)?.["approved_in"] === "chat",
                )
              : held.wants
                ? `${ended === "allowed" ? "Allowed" : "Denied"} · ${held.wants}`
                : doneLine(ended, held.cap, subject, held.input)) + (ruleLost ? `. ${RULE_LOST}` : ""),
    };
    return made ? <MadeAgentDone {...done} name={made} data={data} onOpen={onOpenAgent!} /> : <CardDone {...done} ok={ended === "allowed"} />;
  }
  const act = (key: "approve" | "reject", note?: string, after?: () => Promise<unknown>): void => {
    if (key === "approve" && !ready) return;
    setBusy(true);
    setLine(null);
    // allowing a key binding approves every domain it names for every key it binds, then lets the binding through: the key's page lists them under Sent to
    if (key === "approve" && keyBind?.found) {
      // the connection's own record of where its key may go is the connector module's, apart from the Vault's list: a held set_secret on a connection allows what was shown there too
      const connectionId = held.cap === "connections.set_secret" ? held.input["connectionId"] : undefined;
      if (typeof connectionId === "string" && pending === "denied") {
        // not the person's to see: nothing is saved or answered, and a retry would only be refused again
        setBusy(false);
        setLine(DENIED_LINE);
        return;
      }
      // where the key may go could not be read: the hold is not answered and nothing is saved; the list is read again, and Allow stays off until that ends
      if (typeof connectionId === "string" && pending === "failed") {
        setLine(PENDING_LINE);
        void readPending(connectionId).then((p) => {
          if (!mounted.current) return;
          setPending(p);
          setBusy(false);
          if (p === "denied") setLine(DENIED_LINE);
          else if (p !== "failed") setLine(null);
        });
        return;
      }
      /** true when the connection's record took the list; false when it was refused (the card shows why and the list as it is now) */
      const record = async (): Promise<boolean> => {
        if (typeof connectionId !== "string" || pending === null || pending === "failed" || pending === "denied")
          return true;
        try {
          // the list the card named: approve_hosts refuses when the connector's addresses are no longer exactly these
          await data.call("connections.approve_hosts", { connectionId, hosts: pending });
          return true;
        } catch (e) {
          const fresh = await readPending(connectionId);
          if (mounted.current) {
            setPending(fresh);
            setBusy(false);
            setLine(e instanceof Error && e.message ? e.message : CHANGED_LINE);
          }
          return false;
        }
      };
      // the Vault's list is written only after the connection's record took the same list: a refusal or a failed read saves nothing anywhere
      void Promise.resolve(data.call("tasks.get", { taskId }))
        .then((r) => {
          // these addresses are saved before the yes, so the question is asked for once more: a changed one saves nothing
          if (((r as CapMap["tasks.get"]["out"]).task.digest ?? "") === version) return record();
          setBusy(false);
          void load();
          return false;
        })
        .then(async (done) => {
          if (!done) return;
          try {
            await Promise.all(
              keyBind.items.flatMap((i) =>
                keyBind.hosts.map((host) =>
                  Promise.resolve(data.call("automations.key_hosts.allow", { vaultItemId: i.itemId, host })),
                ),
              ),
            );
          } catch {
            // the connection's record took the list, the Vault's did not: say exactly that, so the retry is understood
            setBusy(false);
            setLine(
              typeof connectionId === "string" && pending !== null
                ? SAVE_FAILED_AFTER_RECORD
                : "Could not save where the key may go. Try again.",
            );
            return;
          }
          answerTask(key, note, after);
        })
        .catch(() => {
          setBusy(false);
          setLine("Could not save where the key may go. Try again.");
        });
      return;
    }
    answerTask(key, note, after);
  };
  const answerTask = (key: "approve" | "reject", note?: string, after?: () => Promise<unknown>): void => {
    void Promise.resolve(data.call("tasks.act", answerOf(key, note)))
      .then(
        async () => {
          setOutcome(key === "approve" ? "allowed" : "denied");
          await after?.().catch(() => setRuleLost(true));
        },
        (e: unknown) => {
          setLine(
            isDecided(e)
              ? DECIDED_LINE
              : e instanceof Error && e.message
                ? `Failed. ${e.message}`
                : "Failed. Try again.",
          );
          void load();
        },
      )
      .finally(() => setBusy(false));
  };
  /** Allow this and every call like it from this agent in this chat, for 30 days. The rule is the Gate's; /permissions lists it and takes it back. */
  const always = (): void =>
    // the yes first: a refused one must leave no rule behind
    act("approve", undefined, async () =>
      keyApprove !== null
        ? data.call("automations.key_hosts.allow", { vaultItemId: keyApprove.itemId, host: keyApprove.host })
        : data.call("gate.allow.set", { act: "approve", target: held.cap, agentId, threadId: data.threadId }),
    );
  // an outside agent asking its person: what happens, that it runs as them, and every input
  // the sentence above says it is a preview copy: the raw flag is not also listed as a row
  const rows = [
    ...(answered === null ? [] : [{ label: "Answering", text: answered }]),
    ...(held.plain ? plainRows(held) : held.what ? askRows(task.blocks) : (held.rows ?? excerptLines(held.input, held.cap))),
  ].filter((r) => !(held.note && r.label === "Plain ok"));
  // a key's test read names the key the server resolved, with its name, and the host: "Scout wants to send #Notely (Notely API key) to api.notely.com"
  const both = (xs: readonly string[]): string =>
    xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}` : (xs[0] ?? "");
  const bindLine = keyBind?.found
    ? `${agent} wants to use ${both(keyBind.items.map((i) => i.handle))} with ${both([...new Set([...keyBind.hosts, ...(Array.isArray(pending) ? pending : [])].map(hostWords))])}`
    : null;
  const keyLine =
    bindLine ??
    (held.cap === "automations.try_read"
      ? keyRead?.found
        ? `${agent} wants to send ${keyRead.handle} (${keyRead.name}) to ${keyRead.host}`
        : `${agent} wants to send a key you cannot see${keyRead?.host ? ` to ${keyRead.host}` : ""}`
      : null);
  // a teammate's plain question (no capability behind it: pressing answers the agent, nothing runs) is a quiet line with two buttons, never an approval card and never Allow or Deny
  if (held.plain)
    return (
      <View testID={`approval-plain-${taskId}`} accessibilityLabel={`${agent} asks: ${task.title}`} style={st.quiet}>
        <Text style={st.quietText}>{`${agent} asks: ${task.title}`}</Text>
        {held.detail ? <Text style={st.quietDetail}>{held.detail}</Text> : null}
        <View style={st.quietRow}>
          {/* ui-rows-lint: not a list (the two answer buttons) */}
          {[
            changedOpen
              ? { k: "read", label: READ_LABEL, press: read, off: busy }
              : { k: "yes", label: "Yes", press: () => act("approve"), off: busy || !ready },
            { k: "no", label: "No", press: () => act("reject"), off: busy },
          ].map(({ k, label, press, off }) => (
            <Pressable
              key={k}
              testID={`approval-${k}-${taskId}`}
              accessibilityRole="button"
              accessibilityLabel={label}
              disabled={off}
              onPress={press}
              style={st.quietBtn}
            >
              <Text style={st.quietBtnText}>{label}</Text>
            </Pressable>
          ))}
        </View>
        {changedOpen ? <Text style={st.quietDetail}>{CHANGED_OPEN_LINE}</Text> : null}
        {line ? <Text style={st.quietDetail}>{line}</Text> : null}
      </View>
    );
  // a held read of a web page: the host on the first line, and the whole address in a block of its own that wraps and scrolls, so a person can read all of what would be opened
  const webRead = held.cap === "computers.chrome.read" ? webReadParts(held.input) : null;
  // a key or a held act reads as what it wants
  const headline = webRead
    ? `${agent} wants to read a web page on ${webRead.host}`
    : held.plain
      ? `${agent} asks: ${task.title}`
      : held.what
        ? askLine(agent, held.what)
        : `${keyLine ?? (held.wants ? `${agent} wants to ${held.wants}` : null) ?? wantsLine(agent, held.cap, subject, held.input)}${held.later ? laterTail(held.later, due, now) : ""}`;
  let hidden = 0;
  const cut = (text: string): string => {
    if (open) return text;
    const f = fold(text);
    hidden += f.hidden;
    return f.hidden ? `${f.head}\u2026` : text;
  };
  const changed = diff?.lines ?? [];
  const seen = open ? changed : changed.slice(0, FOLD_LINES).map((l) => ({ ...l, text: cut(l.text) }));
  if (!open) for (const l of changed.slice(FOLD_LINES)) hidden += l.text.length;
  const isLink = (t: string): boolean => /^https?:\/\/\S+$/.test(t);
  const shown =
    changed.length > 0 || webRead ? [] : rows.map((r) => ({ ...r, say: isLink(r.text) ? r.text : cut(r.text) }));
  return (
    <Card
      kind="decision"
      testID={`approval-${taskId}`}
      label={headline}
      onCancel={denying ? () => setDenying(false) : undefined}
    >
      <CardHead
        title={headline}
        lead={<Face name={agent} seedId={face ?? faceSeed ?? agentId} kind={face ? "person" : "agent"} size={20} />}
      />
      {held.note && madeByGate(task) ? (
        <HoldNote note={held.note} names={held.noteSigners} testID={`approval-note-${taskId}`} inset={CARD_INSET} />
      ) : null}
      {diff && diff.lines.length > 0 ? (
        <View testID={`approval-diff-${taskId}`} style={st.excerpt}>
          {collect(
            seen.map((l, i) => ({ ...l, i })),
            (l) => (
              <View key={l.i} style={st.diffLine}>
                <Text style={[st.mark, { color: l.kind === "add" ? "var(--ok)" : "var(--danger)" }]}>
                  {l.kind === "add" ? "+" : "\u2212"}
                </Text>
                <Text style={[st.value, l.kind === "del" && st.del]}>{l.text}</Text>
              </View>
            ),
          )}
          {diff.more > 0 ? <Text style={st.label}>{`+${diff.more} more`}</Text> : null}
        </View>
      ) : webRead ? (
        <View testID={`approval-address-${taskId}`} style={st.excerpt}>
          <Text
            style={st.label}
          >{`Address${webRead.address.length > 120 ? ` (${webRead.address.length} characters)` : ""}`}</Text>
          <ScrollView style={st.address} nestedScrollEnabled>
            <Text selectable style={st.mono} {...({ dataSet: { vyreAddress: "1" } } as object)}>
              {webRead.address}
            </Text>
          </ScrollView>
        </View>
      ) : shown.length > 0 ? (
        <View testID={`approval-excerpt-${taskId}`} style={st.excerpt}>
          {collect(shown.map((r, i) => ({ ...r, i })), (r) => (
            <View key={r.i} style={st.line}>
              <Text style={st.label}>{r.label}</Text>
              {isLink(r.text) ? (
                <Text
                  accessibilityRole="link"
                  {...({ href: r.text, hrefAttrs: { target: "_blank", rel: "noopener noreferrer" } } as object)}
                  style={st.link}
                >
                  {r.text.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "")}
                </Text>
              ) : (
                <Text style={st.value}>{r.say}</Text>
              )}
            </View>
          ))}
        </View>
      ) : null}
      {denying ? (
        <CardDeny
          ids={{
            reason: `approval-reason-${taskId}`,
            back: `approval-back-${taskId}`,
            go: `approval-deny-go-${taskId}`,
          }}
          busy={busy}
          onBack={() => setDenying(false)}
          onDeny={(r) => act("reject", denyNote(r))}
        />
      ) : (
        <CardActions
          busy={busy}
          {...(changedOpen ? { note: <Text style={st.value}>{CHANGED_OPEN_LINE}</Text> } : {})}
          secondary={[
            ...(allowable && !hidden && ready
              ? [
                  {
                    label: "Always allow",
                    onPress: always,
                    testID: `approval-always-${taskId}`,
                    disabled: pending === "denied",
                  },
                ]
              : []),
            { label: "Deny", onPress: () => setDenying(true), testID: `approval-deny-${taskId}` },
          ]}
          primary={
            hidden
              ? {
                  label: showAllLabel(hidden),
                  onPress: () => setOpenedFor(version),
                  testID: `approval-showall-${taskId}`,
                }
              : changedOpen
                ? { label: READ_LABEL, onPress: read, testID: `approval-read-${taskId}` }
                : {
                    label: "Allow",
                    onPress: () => act("approve"),
                    testID: `approval-allow-${taskId}`,
                    disabled: pending === "denied" || !ready,
                  }
          }
          error={line}
        />
      )}
    </Card>
  );
}

const st = StyleSheet.create({
  quiet: { gap: 4, paddingVertical: 4 },
  quietText: { fontSize: 13.5, lineHeight: 19, color: "var(--ink-2)" as string },
  quietDetail: { fontSize: 12.5, lineHeight: 18, color: "var(--ink-3)" as string },
  quietRow: { flexDirection: "row", gap: 8 },
  quietBtn: {
    paddingHorizontal: 12,
    height: 28,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: "var(--line)" as string,
  },
  quietBtnText: { fontSize: 13, color: "var(--ink)" as string },
  excerpt: { gap: 6, padding: 10, borderRadius: 12, backgroundColor: CARD_INSET },
  line: { gap: 1 },
  label: { fontSize: 11.5, color: "var(--ink-3)" as string },
  link: { fontSize: 13, lineHeight: 18, color: "var(--accent)" as string },
  value: { fontSize: 13, lineHeight: 18, color: "var(--ink)" as string },
  // about six lines of the monospaced address, then it scrolls
  address: { maxHeight: 112 },
  mono: {
    fontSize: 12.5,
    lineHeight: 18,
    color: "var(--ink)" as string,
    fontFamily: "monospace",
    ...({ wordBreak: "break-all", whiteSpace: "pre-wrap" } as object),
  },
  diffLine: { flexDirection: "row", gap: 8 },
  mark: { width: 12, fontSize: 13, fontWeight: "600" },
  del: { color: "var(--ink-3)" as string, textDecorationLine: "line-through" },
});
