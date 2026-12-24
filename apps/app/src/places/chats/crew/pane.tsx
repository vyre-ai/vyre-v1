// The Crew pane (owner, 4 Nov 2026, prototype p-crew). The overview: one sentence of totals, a Show menu, the helpers sorted needs you first, a token bar, the timeline of who ran when, "Ran together", Stop all and the
// keys. A row opens that helper's peek: its brief, what it is on, its answer, the notes between it and the agent that started it, cost and time, Ask it something, Open chat and Stop. All of it from engine.crew.status
// and the helper's own chat; nothing is estimated.
import { doneWords, stepWords } from "../../../../../../lib/plain-words.ts";
import { vyreLink } from "../menus/actions-b.ts";
import { useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { Platform, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { Avatar } from "../../../../../../ui/src/Avatar/index.tsx";
import { useMenu } from "../../../../../../ui/src/Menu/index.tsx";
import { accountName, modelName } from "../../../../../../lib/model-names.ts";
import { blockLine } from "../helper/model.ts";
import { HelperHooksSection } from "../helper/HelperHooks.tsx";
import { Row } from "../../../../../../ui/src/Row/index.tsx";
import { FolderMovePicker } from "../../files/tree/FolderMovePicker.tsx";
import { CrewTabs } from "./run/CrewTabs.tsx";
import { CompareView, RerunForm, SaveAgentForm, toolsWords, useCompare, useMayAct } from "./run/rerun.tsx";
import type { RunData } from "./run/useRun.ts";
import { RecordPicker } from "../../records/RecordPicker.tsx";
import type { PickedRecord } from "../../records/RecordPicker.tsx";
import { HelperChip, MemberRing, timeOf, useNow } from "./strip.tsx";
import {
  clock,
  isCode,
  keyAction,
  testsWords,
  lineOf,
  modelTag,
  money,
  nameOf,
  ranTogether,
  roleOf,
  shows,
  sorted,
  span,
  timeline,
  sideBySide,
  tokenSplit,
  tokens,
  totalsLine,
  faceSeed,
  middle,
  totalsParts,
  sortedBy,
} from "./model.ts";
import type { CrewMember, CrewStatusOut, Show, SortKey } from "./model.ts";
import type { Call } from "./status.ts";
import { stateWordOrMark } from "./state-word.tsx";

const web = Platform.OS === "web";
const SHOW: Array<{ key: Show; label: string }> = [
  { key: "all", label: "All" },
  { key: "working", label: "Working" },
  { key: "needs_you", label: "Needs you" },
  { key: "done", label: "Done" },
  { key: "failed", label: "Failed" },
];
/** Blocks of a helper's chat that are bookkeeping, not steps a person reads. */
const NOT_STEPS = new Set(["helper_note", "turn_status", "tool_steps", "link_card", "question", "plan"]);
const NONE: Record<Show, string> = {
  all: "No helpers yet.",
  working: "No helper is working right now.",
  needs_you: "No helper needs you.",
  done: "No helper is done yet.",
  failed: "No helper failed.",
};
const BAR = {
  working: "var(--accent)",
  needs_you: "var(--warn)",
  done: "var(--accent)",
  failed: "var(--ink-4)",
  stopped: "var(--ink-4)",
} as const;

function Face({ m, size = 34 }: { m: CrewMember; size?: number }): ReactElement {
  return (
    <View style={{ width: size, height: size, alignItems: "center", justifyContent: "center" }}>
      <MemberRing state={m.state} size={size} id={`crew-pane-${m.id}`} />
      <Avatar name={nameOf(m)} seedId={faceSeed(m)} kind="agent" size={Math.round(size * 0.74)} />
    </View>
  );
}

/** The Show menu: which helpers the list keeps. The one now showing is checked. */
export const showEntries = (
  current: Show,
  pick: (s: Show) => void,
): Array<{ label: string; checked: boolean; onSelect: () => void }> =>
  SHOW.map((o) => ({ label: o.label, checked: o.key === current, onSelect: () => pick(o.key) }));

export function CrewOverview({
  status,
  call,
  threadId,
  onPeek,
  onRefresh,
  onOpenThread,
  run,
  initialShow = "all",
}: {
  /** The runtime's reads the chat already shares: the Board and Tokens tabs show these and read nothing of their own. */
  run?: RunData;
  status: CrewStatusOut;
  call: Call;
  threadId: string;
  onPeek: (id: string) => void;
  onRefresh: () => void;
  /** Opens a helper's own chat: what a press on a row of "Running and asleep" does when that run has one. */
  onOpenThread?: (threadId: string) => void;
  initialShow?: Show;
}): ReactElement {
  const [show, setShow] = useState<Show>(initialShow);
  const menu = useMenu();
  const live = status.totals.working + status.totals.needsYou > 0;
  // Stop all ends everything that works here: helpers and teammates, and the helpers and jobs the engine left running in the background
  const stoppable = status.members.some((m) => m.state === "working" || m.state === "needs_you");
  const now = useNow(live);
  const [sortKey, setSortKey] = useState<SortKey>("state");
  const all = sortedBy(status.members, sortKey);
  const rows = all.filter((m) => shows(m, show));
  const tl = timeline(all, now);
  const together = ranTogether(all);
  const split = tokenSplit(status.totals);
  const stopAll = (): void => {
    void Promise.resolve(call("engine.helpers.stop_all", { threadId })).then(onRefresh, () => undefined);
  };
  useEffect(() => {
    if (!web) return undefined;
    const on = (e: KeyboardEvent): void => {
      const a = keyAction(e, rows);
      if (!a) return;
      e.preventDefault();
      if (a.kind === "stop_all") {
        if (stoppable) stopAll();
      } else onPeek(a.id);
    };
    (globalThis as { addEventListener?: (t: string, f: (e: KeyboardEvent) => void) => void }).addEventListener?.(
      "keydown",
      on,
    );
    return () =>
      (
        globalThis as { removeEventListener?: (t: string, f: (e: KeyboardEvent) => void) => void }
      ).removeEventListener?.("keydown", on);
  });
  return (
    <View testID="crew-overview" style={st.page}>
      <Text accessibilityRole="header" style={st.title}>
        Crew
      </Text>
      <CrewTabs
        call={call}
        threadId={threadId}
        {...(run ? { run } : {})}
        {...(onOpenThread ? { onOpenThread } : {})}
        helpers={
          <>
            <Text testID="crew-overview-totals" style={st.sub}>
              {/* ui-rows-lint: not a list (the totals are one sentence; each part is a word you press to sort) */}
              {totalsParts(status.totals).map((p, i) => (
                <Text key={p.key}>
                  {i > 0 ? " · " : ""}
                  <Text
                    accessibilityRole="button"
                    testID={`crew-sort-${p.key}`}
                    onPress={() => setSortKey(p.key)}
                    style={sortKey === p.key && p.key !== "state" ? st.sortOn : undefined}
                  >
                    {p.text}
                  </Text>
                </Text>
              ))}
            </Text>
            <View style={st.bar}>
              <Pressable
                accessibilityRole="button"
                testID="crew-show"
                onPress={(e) => {
                  const r = (e as unknown as { nativeEvent?: { pageX?: number; pageY?: number } }).nativeEvent;
                  menu.show(showEntries(show, setShow), r?.pageX ?? 0, r?.pageY ?? 0, "context", { label: "Show" });
                }}
                style={st.quiet}
              >
                <Text style={st.quietText}>{`Show: ${SHOW.find((o) => o.key === show)!.label} ▾`}</Text>
              </Pressable>
              {stoppable ? (
                <Pressable accessibilityRole="button" testID="crew-stop-all" onPress={stopAll} style={st.quiet}>
                  <Text style={st.quietText}>Stop all</Text>
                </Pressable>
              ) : null}
            </View>

            {rows.length === 0 ? (
              <Text testID="crew-empty-show" style={st.hint}>
                {NONE[show]}
              </Text>
            ) : (
              <View testID="crew-rows" style={st.card}>
                {/* ui-rows-lint: not a list (the same helper rows as the strip in the chat: a face in a ring with a state, a name, a line and a clock) */}
                {rows.map((m, i) => (
                  <HelperChip
                    key={m.id}
                    m={m}
                    now={now}
                    index={i}
                    last={i === rows.length - 1}
                    onPress={() => onPeek(m.id)}
                  />
                ))}
              </View>
            )}

            {/* Side by side says something only when two or more helpers have run long enough to compare; one bar, or bars of a second each, mean nothing */}
            {sideBySide(all) ? <Text style={st.section}>Side by side</Text> : null}
            <View testID="crew-timeline" style={{ gap: 3 }}>
              {(sideBySide(all) ? all : []).map((m, i) => (
                <Row
                  key={m.id}
                  id={`crew-tl-${m.id}`}
                  title={nameOf(m)}
                  onPress={() => onPeek(m.id)}
                  leading={
                    <View style={{ marginRight: 8 }}>
                      <Avatar name={nameOf(m)} seedId={faceSeed(m)} kind="agent" size={18} />
                    </View>
                  }
                  trailing={
                    <View style={st.tlt}>
                      <View
                        testID={`crew-tl-${m.id}-bar`}
                        style={
                          {
                            position: "absolute",
                            top: 0,
                            bottom: 0,
                            left: `${(tl[i]?.left ?? 0) * 100}%`,
                            width: `${(tl[i]?.width ?? 1) * 100}%`,
                            borderRadius: 5,
                            backgroundColor: BAR[m.state] as string,
                            opacity: m.state === "failed" || m.state === "stopped" ? 0.5 : 1,
                          } as object
                        }
                      />
                    </View>
                  }
                />
              ))}
            </View>
            {together ? (
              <Text testID="crew-ran-together" style={st.together}>
                {together}
              </Text>
            ) : null}

            {status.totals.costMicros > 0 ? (
              <View style={st.kv}>
                <Text style={st.k}>Total cost</Text>
                <Text testID="crew-cost" style={st.v}>
                  {money(status.totals.costMicros)}
                </Text>
              </View>
            ) : null}
            <View style={st.kv}>
              <Text style={st.k}>Total time</Text>
              <Text testID="crew-time" style={st.v}>
                {span(status.totals.elapsedMs)}
              </Text>
            </View>
            {status.totals.tokensIn + status.totals.tokensOut > 0 ? (
              <View testID="crew-tokens" style={{ gap: 5, marginTop: 6 }}>
                <View style={st.tokbar}>
                  <View style={{ flex: split.input, backgroundColor: "var(--accent)" as string }} />
                  <View style={{ flex: split.output, backgroundColor: "var(--ok)" as string }} />
                </View>
                <Text style={st.hint}>
                  {tokens(status.totals.tokensIn)} in · {tokens(status.totals.tokensOut)} out
                </Text>
              </View>
            ) : null}
            {status.totals.filesChanged > 0 ? (
              <View style={st.kv}>
                <Text style={st.k}>Files changed</Text>
                <Text testID="crew-files" style={st.v}>
                  {status.totals.filesChanged} ·{" "}
                  <Text style={{ color: "var(--ok)" as string }}>+{status.totals.added}</Text>{" "}
                  <Text style={{ color: "var(--danger)" as string }}>−{status.totals.deleted}</Text>
                </Text>
              </View>
            ) : null}
            <Text testID="crew-keys" style={st.keys}>
              ⌘ . stops all · ⌥ 1 to ⌥ 9 jump to a helper
            </Text>
          </>
        }
      />
    </View>
  );
}

type Cat = {
  accounts: Array<{
    ref: string;
    provider: string;
    label: string;
    models: Array<{ model: string; title?: string; tier?: string; available: boolean }>;
  }>;
};

/** The choices for Change model: each account the person may use with the models it can run now, the one on the helper left out. */
export function modelChoices(
  cat: Cat,
  current?: string,
): Array<{ account: string; accountLabel: string; model: string; tier?: string }> {
  return cat.accounts.flatMap((a) =>
    a.models
      .filter((m) => m.available && m.model !== current)
      .map((m) => ({ account: a.ref, accountLabel: a.label, model: m.model, ...(m.tier ? { tier: m.tier } : {}) })),
  );
}

/** The confirm line: what restarting costs, in what the helper has really used so far. */
export const restartWords = (name: string, model: string, spentMicros: number): string =>
  `Restart ${name} on ${modelName(model)}? It has used ${money(spentMicros)} so far and starts over.`;

function ChangeModel({ member, call, onDone }: { member: CrewMember; call: Call; onDone: () => void }): ReactElement {
  const [open, setOpen] = useState(false);
  const [cat, setCat] = useState<Cat | null>(null);
  const [pick, setPick] = useState<{ account: string; accountLabel: string; model: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const show = (): void => {
    setOpen(true);
    void Promise.resolve(
      call("engine.helper_models", { threadId: member.parentThreadId, agentId: member.agentId }),
    ).then(
      (r) => setCat(r as Cat),
      () => setErr("The models could not be read. Try again."),
    );
  };
  const go = (): void => {
    if (!pick) return;
    void Promise.resolve(
      call("engine.helpers.change_model", {
        threadId: member.parentThreadId,
        helperId: member.id,
        account: pick.account,
        model: pick.model,
      }),
    ).then(
      () => {
        setOpen(false);
        setPick(null);
        onDone();
      },
      () => setErr("It could not restart on that model."),
    );
  };
  if (!open)
    return (
      <Pressable accessibilityRole="button" testID="crew-peek-change-model" onPress={show} style={st.pill}>
        <Text style={st.pillText}>Change model</Text>
      </Pressable>
    );
  const choices = cat ? modelChoices(cat, member.model) : [];
  return (
    <View testID="crew-change-model" style={{ gap: 6, marginTop: 8 }}>
      {pick ? (
        <>
          <Text testID="crew-change-confirm" style={st.rowLine}>
            {restartWords(nameOf(member), pick.model, member.costMicros)}
          </Text>
          <View style={st.actions}>
            <Pressable
              accessibilityRole="button"
              testID="crew-change-go"
              onPress={go}
              style={[st.pill, { backgroundColor: "var(--accent)" as string }]}
            >
              <Text style={[st.pillText, { color: "var(--accent-ink)" as string }]}>Restart</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              testID="crew-change-cancel"
              onPress={() => setPick(null)}
              style={st.pill}
            >
              <Text style={st.pillText}>Cancel</Text>
            </Pressable>
          </View>
        </>
      ) : cat === null ? (
        <Text style={st.hint}>Reading the models…</Text>
      ) : choices.length === 0 ? (
        <Text testID="crew-change-none" style={st.hint}>
          No other model is available right now.
        </Text>
      ) : (
        choices.map((c) => (
          <Row
            key={`${c.account}:${c.model}`}
            id={`crew-change-${c.model}`}
            title={modelName(c.model)}
            note={`${accountName(c.accountLabel)}${c.tier ? ` · ${c.tier}` : ""}`}
            onPress={() => setPick(c)}
          />
        ))
      )}
      {err ? (
        <Text testID="crew-change-error" style={st.hint}>
          {err}
        </Text>
      ) : null}
    </View>
  );
}

type StepBlock = { id: string; type: string; data?: unknown; state?: string };
export interface HelperStep {
  id: string;
  title: string;
  sub: string;
  state?: string;
}

/** The steps a helper has taken, in plain words, from the blocks of its own chat: the blocks that are work, not notes. A tool's call, what it touched and its result are one step ("Reading next-week.ics"). */
export function stepsOf(all: readonly StepBlock[]): HelperStep[] {
  const blocks = all.filter((b) => !NOT_STEPS.has(b.type));
  const dat = (b: { data?: unknown }): Record<string, unknown> =>
    typeof b.data === "object" && b.data !== null ? (b.data as Record<string, unknown>) : {};
  const ended = new Set(blocks.filter((b) => b.type === "tool_result").map((b) => String(dat(b)["id"] ?? "")));
  const detail = new Map(
    blocks
      .filter((b) => b.type === "tool_input")
      .map((b) => [String(dat(b)["id"] ?? ""), String(dat(b)["detail"] ?? "")] as const),
  );
  return blocks
    .filter((b) => b.type !== "tool_input" && b.type !== "tool_result")
    .map((b) => {
      if (b.type === "tool_call") {
        const id = String(dat(b)["id"] ?? "");
        return {
          id: b.id,
          title: ended.has(id)
            ? doneWords(
                String(dat(b)["name"] ?? ""),
                typeof dat(b)["label"] === "string" ? String(dat(b)["label"]) : undefined,
                typeof dat(b)["ran"] === "string" ? String(dat(b)["ran"]) : undefined,
              )
            : stepWords(
                String(dat(b)["name"] ?? ""),
                (typeof dat(b)["detail"] === "string" && dat(b)["detail"] !== ""
                  ? String(dat(b)["detail"])
                  : undefined) ??
                  (detail.get(id) || undefined),
              ),
          sub: "",
          state: ended.has(id) ? "done" : "live",
        };
      }
      const l = blockLine(b as never);
      return { id: b.id, title: l.title, sub: l.sub, ...(b.state ? { state: b.state } : {}) };
    });
}

type Note = {
  messageId: string;
  who: "brief" | "person" | "parent" | "helper";
  authorId: string;
  body: string;
  kind?: string;
  state?: string;
  seenAt?: number;
  restart?: boolean;
};
const WHO = { brief: "Brief", person: "You", parent: "Agent", helper: "Helper" } as const;

/** The first sentence of what a helper found, as the start of a task title. */
export const taskTitleOf = (m: Pick<CrewMember, "found" | "title">): string =>
  `Follow up: ${(m.found ?? m.title)
    .split(/(?<=[.!?])\s/)[0]!
    .replace(/[.!?]$/, "")
    .slice(0, 100)}`;

type PeekTab = "transcript" | "files" | "compare" | "details";

/** A helper's pane. Keyed by the helper: opening another one starts clean, so a draft, a made task or a saved file of one can never be read, sent or filed under another. */
export function CrewPeek(props: PeekProps): ReactElement {
  return <CrewPeekFor key={props.member.id} {...props} />;
}

interface PeekProps {
  member: CrewMember;
  call: Call;
  nameOfId?: (id: string) => string;
  onBack: () => void;
  onOpenChat: (threadId: string) => void;
  onRefresh: () => void;
  /** The person looking: a finished helper's result can become their task. */
  meId?: string;
}

function CrewPeekFor({ member, call, nameOfId, onBack, onOpenChat, onRefresh, meId }: PeekProps): ReactElement {
  const [notes, setNotes] = useState<Note[]>([]);
  const [steps, setSteps] = useState<HelperStep[]>([]);
  const [text, setText] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [tab, setTab] = useState<PeekTab>("transcript");
  // what a finished result can become: a task for the person looking (a title to confirm, then made once)
  const [draft, setDraft] = useState<string | null>(null);
  const [made, setMade] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<string | null>(null);
  const [pickRecord, setPickRecord] = useState(false);
  const [addedTo, setAddedTo] = useState<string | null>(null);
  // finished work becomes an agent, or runs again beside the first (r42-runtime slice 7); the compare reads while there is a re-run
  const [form, setForm] = useState<"agent" | "rerun" | null>(null);
  const [agentMade, setAgentMade] = useState<{ name: string; tools: string } | null>(null);
  // a different helper opens on its transcript, never on the tab the last one was left on
  useEffect(() => {
    setTab("transcript");
    setForm(null);
    setAgentMade(null);
  }, [member.id]);
  const live = member.state === "working" || member.state === "needs_you";
  const now = useNow(live);
  const fileCount = member.files?.length ?? 0;
  const finished = member.state === "done" && member.runId !== undefined;
  // someone who only watches the chat is not offered these (the server would refuse them), and reads no compare
  const mayAct = useMayAct(call, member.runId, finished && meId !== undefined);
  // Retry is for someone who manages the run; read for a helper that ended without a result too. No run behind it (an older server): the press is the server's to answer.
  const endedBad = member.state === "failed" || member.state === "stopped";
  const mayRetry = useMayAct(call, member.runId, endedBad);
  const compare = useCompare(call, member.runId, finished && mayAct && member.kind !== "subagent");
  const reruns = Math.max(0, compare.sides.length - 1);
  // what a helper returned, in full; nothing to turn into a task, a file or a note when it returned nothing
  const resultText = (member.answer || member.found || "").trim();
  // only the tabs that have something: the transcript and the details are always there, the files when it touched any or is code
  const tabList: Array<{ key: PeekTab; label: string; count?: number }> = [
    { key: "transcript", label: "Transcript" },
    ...(isCode(member) || fileCount > 0
      ? [{ key: "files" as const, label: "Files", ...(fileCount > 0 ? { count: fileCount } : {}) }]
      : []),
    ...(reruns > 0 ? [{ key: "compare" as const, label: "Compare", count: reruns }] : []),
    { key: "details", label: "Details" },
  ];
  // a subagent the engine started in its own turn: no chat of its own, so no notes, no steering, no model to change; the row says all there is
  const own = member.kind === "subagent";
  useEffect(() => {
    if (own) return undefined;
    let dead = false;
    const read = (): void => {
      void Promise.resolve(call("chat.helper.notes", { threadId: member.id })).then(
        (r) => {
          if (!dead) setNotes((r as { notes: Note[] }).notes);
        },
        () => undefined,
      );
      // the steps it has taken, in plain words: the blocks of its own chat that are work, not notes
      void Promise.resolve(call("chat.messages.list", { threadId: member.id })).then(
        (r) => {
          if (dead) return;
          setSteps(
            stepsOf(
              ((r as { messages?: Array<{ blocks: StepBlock[] }> } | undefined)?.messages ?? []).flatMap(
                (m) => m.blocks,
              ),
            ),
          );
        },
        () => undefined,
      );
    };
    read();
    const t = live ? setInterval(read, 2500) : undefined;
    (t as { unref?: () => void } | undefined)?.unref?.();
    return () => {
      dead = true;
      if (t) clearInterval(t);
    };
  }, [call, member.id, member.state, live, own]);
  const brief = notes.find((n) => n.who === "brief");
  const log = notes.filter(
    (n) => n.restart !== true && ((n.who !== "brief" && n.kind !== undefined) || n.who === "person"),
  );
  const retry = (): void => {
    const instruction = brief?.body ?? "";
    if (instruction === "") {
      setErr("There is no brief to start again from.");
      return;
    }
    void Promise.resolve(
      call("chat.helper.start", {
        threadId: member.parentThreadId,
        title: member.title,
        instruction,
        retryOf: member.id,
        idempotencyKey: `retry-${member.id}-${Date.now()}`,
      }),
    ).then(onRefresh, () => setErr("It could not start again."));
  };
  // the result becomes a task for the person looking: its title is confirmed, the summary is what the helper found, it points back at the chat; one key per helper so a second press never makes a second task
  const makeTask = (): void => {
    const title = (draft ?? "").trim();
    if (title === "" || meId === undefined) return;
    setErr(null);
    void Promise.resolve(
      call("tasks.create", {
        title: title.slice(0, 120),
        summary: resultText.slice(0, 4000),
        assigned: { kind: "person", id: meId },
        source: { kind: "chat", id: member.parentThreadId },
        idempotencyKey: `helper-task-${member.id}-${meId}`,
      }),
    ).then(
      () => {
        setMade(title);
        setDraft(null);
      },
      () => setErr("The task could not be made. Try again."),
    );
  };
  // the result as a file: in a folder the person picks (never the top of Files, which holds no file), named for the helper, one key per helper
  const saveTo = (folderId: string | null): void => {
    if (folderId === null) {
      setErr("Pick a folder to save in.");
      return;
    }
    const name = `${nameOf(member)} result.md`;
    setErr(null);
    void Promise.resolve(
      call("files.create", {
        folderId,
        name,
        content: { text: resultText },
        kind: "markdown",
        idempotencyKey: `helper-file-${member.id}-${folderId}`,
      }),
    ).then(
      () => {
        setSaved(name);
        setSaving(false);
      },
      () => {
        setSaving(false);
        setErr("It could not be saved. Try again.");
      },
    );
  };
  // the result on a record the person picks: a note (what it found, who found it, a link back to this chat) and the result as a markdown file in the record's own Files folder
  // (the folder the Space makes for it, the one its Files tab shows); one key per helper and record, so a repeat adds nothing
  const addTo = (r: PickedRecord): void => {
    setPickRecord(false);
    setErr(null);
    const name = `${nameOf(member)} result.md`;
    const result = resultText;
    let noted = false;
    // the note says the same thing every time (no state of this pane in it), so a retry under the same key is the same payload
    const note = [result, "", `From ${nameOf(member)} in ${vyreLink("chat", member.parentThreadId)}`].join("\n");
    void Promise.resolve(
      call("records.comments.add", {
        type: r.type,
        recordId: r.id,
        text: note,
        idempotencyKey: `helper-record-${member.id}-${r.id}`,
      }),
    )
      .then(() => {
        noted = true;
        setAddedTo(r.title);
        return Promise.resolve(call("projects.files_folder", { type: r.type, recordId: r.id })).then((o) => {
          const folderId = (o as { folderId?: string | null } | null)?.folderId;
          if (!folderId) throw new Error("no folder");
          return call("files.create", {
            folderId,
            name,
            content: { text: result },
            kind: "markdown",
            idempotencyKey: `helper-recfile-${member.id}-${r.id}`,
          });
        });
      })
      .then(
        () => undefined,
        () =>
          setErr(
            !noted
              ? "It could not be added. Try again."
              : "The note was added, but the file could not be saved on the record.",
          ),
      );
  };
  // one message at a time: a second press while the first is on its way sends nothing (each press has its own key, so the server could not tell)
  const steering = useRef(false);
  const send = (): void => {
    const body = text.trim();
    if (body === "" || steering.current) return;
    steering.current = true;
    setErr(null);
    void Promise.resolve(
      call("chat.helper.steer", { threadId: member.id, body, idempotencyKey: `steer-${member.id}-${Date.now()}` }),
    ).then(
      () => {
        steering.current = false;
        // the box is emptied only if it still holds what was sent: words typed since stay
        setText((now) => (now === text ? "" : now));
        onRefresh();
      },
      () => {
        steering.current = false;
        setErr("It could not take that. Ask in its chat.");
      },
    );
  };
  return (
    <View testID="crew-peek" style={st.page}>
      <Pressable accessibilityRole="button" testID="crew-peek-back" onPress={onBack}>
        <Text style={st.back}>‹ Crew</Text>
      </Pressable>
      <View style={st.peekHead}>
        <Face m={member} size={48} />
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text numberOfLines={1} testID="crew-peek-name" style={st.peekName}>
            {nameOf(member)}
          </Text>
          <Text testID="crew-peek-state" style={st.sub}>
            {stateWordOrMark(member.state)} · {timeOf(member, now)}
          </Text>
        </View>
      </View>
      <View testID="crew-peek-tabs" accessibilityRole="tablist" style={st.tabs}>
        {/* ui-rows-lint: not a list (the tabs of one pane: a word each, underlined when open) */}
        {tabList.map((t) => (
          <Pressable
            key={t.key}
            accessibilityRole="tab"
            accessibilityState={{ selected: tab === t.key }}
            testID={`crew-peek-tab-${t.key}`}
            onPress={() => setTab(t.key)}
            style={[st.tab, tab === t.key && st.tabOn]}
          >
            <Text style={[st.tabText, tab === t.key && st.tabTextOn]}>
              {t.label}
              {t.count !== undefined ? <Text style={st.tabCount}> {t.count}</Text> : null}
            </Text>
          </Pressable>
        ))}
      </View>
      <View testID="crew-peek-panel-transcript" style={tab === "transcript" ? undefined : st.hidden}>
        {member.state === "needs_you" ? (
          <View testID="crew-peek-needs" style={st.needs}>
            <Text style={st.needsT}>Needs your OK</Text>
            <Text style={st.rowLine}>{lineOf(member)}</Text>
          </View>
        ) : null}
        {member.state === "failed" || member.state === "stopped" ? (
          <Text testID="crew-peek-line" style={st.rowLine}>
            {lineOf(member)}
          </Text>
        ) : null}
        {/* a subagent's whole brief is its name above: the engine keeps no more of it, so it is not said twice */}
        {own ? null : (
          <>
            <Text style={st.section}>
              Brief from {brief ? (nameOfId?.(brief.authorId) ?? "the agent") : "the agent"}
            </Text>
            <View style={st.brief}>
              <Text testID="crew-peek-brief" style={st.briefText}>
                {brief?.body ?? member.title}
              </Text>
            </View>
          </>
        )}
        {steps.length > 0 ||
        (own && ((member.steps?.length ?? 0) > 0 || member.step !== undefined)) ||
        member.state === "working" ||
        member.state === "needs_you" ? (
          <Text style={st.section}>Steps</Text>
        ) : null}
        {/* ui-rows-lint: not a list (the steps of one agent's plan on a timeline of dots, not list rows) */}
        {own
          ? (member.steps && member.steps.length > 0 ? member.steps : member.step ? [member.step] : []).map((x, i) => (
              <View key={`${i}-${x}`} testID={`crew-step-${i}`} style={st.step}>
                <View
                  style={[
                    st.stepDot,
                    member.state === "working" && i === (member.steps?.length ?? 0) - 1
                      ? { backgroundColor: "var(--accent)" as string }
                      : null,
                  ]}
                />
                <Text numberOfLines={1} style={st.rowLine}>
                  {x}
                </Text>
              </View>
            ))
          : null}
        {steps.length === 0 && !member.step && (member.state === "working" || member.state === "needs_you") ? (
          <View style={st.step}>
            <View style={[st.stepDot, { backgroundColor: "var(--accent)" as string }]} />
            <Text testID="crew-peek-step-start" style={st.rowLine}>
              Getting started
            </Text>
          </View>
        ) : null}
        {/* ui-rows-lint: not a list (what the helper has done, in order: a quiet log of plain-word steps, nothing to press) */}
        {steps.slice(-6).map((x) => (
          <View key={x.id} testID={`crew-step-${x.id}`} style={st.step}>
            <View style={[st.stepDot, x.state === "live" && { backgroundColor: "var(--accent)" as string }]} />
            <Text numberOfLines={1} style={st.rowLine}>
              {x.title}
              {x.sub ? ` · ${x.sub}` : ""}
            </Text>
          </View>
        ))}
        {!own && member.state === "working" && member.step && !steps.some((x) => x.state === "live") ? (
          <View style={st.step}>
            <View style={[st.stepDot, { backgroundColor: "var(--accent)" as string }]} />
            <Text testID="crew-peek-step" numberOfLines={1} style={st.rowLine}>
              {member.step}
            </Text>
          </View>
        ) : null}
        {member.found ? (
          <>
            <Text style={st.section}>{own ? "Returned" : "Answer"}</Text>
            <Text testID="crew-peek-answer" style={st.rowLine}>
              {own ? (member.answer ?? member.found) : member.found}
            </Text>
            {member.state === "done" && meId !== undefined && resultText !== "" ? (
              <View testID="crew-result-actions" style={st.actions}>
                {made !== null ? (
                  <Text testID="crew-result-made" style={st.hint}>
                    Task made: {made}
                  </Text>
                ) : draft === null ? (
                  <Pressable
                    accessibilityRole="button"
                    testID="crew-result-task"
                    onPress={() => setDraft(taskTitleOf(member))}
                    style={st.pill}
                  >
                    <Text style={st.pillText}>Make a task</Text>
                  </Pressable>
                ) : (
                  <View style={st.ask}>
                    <TextInput
                      testID="crew-result-task-title"
                      value={draft}
                      onChangeText={setDraft}
                      onSubmitEditing={makeTask}
                      placeholder="Task"
                      placeholderTextColor="var(--ink-4)"
                      style={st.input}
                    />
                    <Pressable
                      accessibilityRole="button"
                      testID="crew-result-task-go"
                      onPress={makeTask}
                      style={st.pill}
                    >
                      <Text style={st.pillText}>Make</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      testID="crew-result-task-cancel"
                      onPress={() => setDraft(null)}
                      style={st.pill}
                    >
                      <Text style={st.pillText}>Cancel</Text>
                    </Pressable>
                  </View>
                )}
                {saved !== null ? (
                  <Text testID="crew-result-saved" style={st.hint}>
                    Saved: {saved}
                  </Text>
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    testID="crew-result-file"
                    onPress={() => setSaving(true)}
                    style={st.pill}
                  >
                    <Text style={st.pillText}>Save to Files</Text>
                  </Pressable>
                )}
                {addedTo !== null ? (
                  <Text testID="crew-result-added" style={st.hint}>
                    Added to {addedTo}
                  </Text>
                ) : (
                  <Pressable
                    accessibilityRole="button"
                    testID="crew-result-record"
                    onPress={() => setPickRecord(true)}
                    style={st.pill}
                  >
                    <Text style={st.pillText}>Add to a record</Text>
                  </Pressable>
                )}
              </View>
            ) : null}
            {pickRecord ? <RecordPicker call={call} onClose={() => setPickRecord(false)} onPick={addTo} /> : null}
            {saving ? (
              <FolderMovePicker
                moving={{ id: "", name: "" }}
                title="Save to Files"
                verb="Save"
                call={call}
                onClose={() => setSaving(false)}
                onMove={saveTo}
              />
            ) : null}
          </>
        ) : null}
        {finished && mayAct && !own && meId !== undefined && member.runId !== undefined ? (
          <>
            <View testID="crew-finish-actions" style={st.actions}>
              {agentMade !== null ? (
                <Text testID="crew-agent-made" style={st.hint}>
                  {agentMade.name} is now an agent in your Space. {agentMade.tools}
                </Text>
              ) : brief !== undefined ? (
                <Pressable
                  accessibilityRole="button"
                  testID="crew-save-agent"
                  onPress={() => setForm(form === "agent" ? null : "agent")}
                  style={st.pill}
                >
                  <Text style={st.pillText}>Save as an agent</Text>
                </Pressable>
              ) : null}
              <Pressable
                accessibilityRole="button"
                testID="crew-rerun"
                onPress={() => setForm(form === "rerun" ? null : "rerun")}
                style={st.pill}
              >
                <Text style={st.pillText}>Run again</Text>
              </Pressable>
            </View>
            {form === "agent" && brief !== undefined ? (
              <SaveAgentForm
                call={call}
                runId={member.runId}
                name={nameOf(member)}
                role=""
                instructions={brief.body}
                onCancel={() => setForm(null)}
                onSaved={(n, t, left) => {
                  const unknown = left.length > 0 ? ` Left out of its limits, because they did nothing: ${left.join(", ")}.` : "";
                  setAgentMade({ name: n, tools: `${toolsWords(t) ?? ""}${unknown}`.trim() });
                  setForm(null);
                }}
              />
            ) : null}
            {form === "rerun" ? (
              <RerunForm
                call={call}
                runId={member.runId}
                parentThreadId={member.parentThreadId}
                agentId={member.agentId}
                brief={brief?.body ?? ""}
                model={member.model}
                onCancel={() => setForm(null)}
                onStarted={() => {
                  setForm(null);
                  compare.refresh();
                  setTab("compare");
                }}
              />
            ) : null}
          </>
        ) : null}
        {log.length > 0 ? <Text style={st.section}>Notes</Text> : null}
        {/* ui-rows-lint: not a list (a read-only log of what was said between the helper and the agent that started it, each entry a sender and words, nothing to press) */}
        {log.map((n) => (
          <View key={n.messageId} testID={`crew-note-${n.messageId}`} style={st.note}>
            <Text style={st.noteWho}>
              {WHO[n.who]}
              {n.who === "parent" && n.seenAt !== undefined ? " · seen" : ""}
            </Text>
            <Text style={st.rowLine}>{n.body}</Text>
          </View>
        ))}
      </View>
      <View testID="crew-peek-panel-files" style={tab === "files" ? undefined : st.hidden}>
        {isCode(member) ? (
          <>
            <Text style={st.section}>Code</Text>
            <Text testID="crew-peek-code" style={st.mono}>
              {member.branch} · +{member.added ?? 0} −{member.deleted ?? 0} · {member.files?.length ?? 0} files
              {member.tests ? ` · ${testsWords(member.tests)}` : ""}
            </Text>
            {member.tests?.failing ? (
              <Text testID="crew-peek-failing" style={[st.mono, { color: "var(--danger)" as string }]}>
                Failing: {member.tests.failing}
              </Text>
            ) : null}
          </>
        ) : null}
        {(member.files?.length ?? 0) > 0 ? <Text style={st.section}>Files changed</Text> : null}
        {/* ui-rows-lint: not a list (the files this helper changed, each a path and its change, nothing to press) */}
        {(member.files ?? []).slice(0, 12).map((f) => (
          <View key={f.path} testID={`crew-file-${f.path}`} style={st.step}>
            <Text numberOfLines={1} style={[st.rowLine, { flex: 1 }]}>
              {f.path}
            </Text>
            <Text style={st.mono}>
              +{f.added} −{f.deleted}
            </Text>
          </View>
        ))}
      </View>
      <View testID="crew-peek-panel-compare" style={tab === "compare" ? undefined : st.hidden}>
        {reruns > 0 ? <CompareView sides={compare.sides} onOpenThread={onOpenChat} /> : null}
      </View>
      <View testID="crew-peek-panel-details" style={tab === "details" ? undefined : st.hidden}>
        {own ? null : (
          <>
            <Text style={st.section}>Runs on</Text>
            <Text testID="crew-peek-model" style={st.rowLine}>
              {member.model
                ? `${modelTag(member)}${member.accountLabel ? ` · ${accountName(member.accountLabel)}` : ""}`
                : "The same model as the chat"}
            </Text>
            {live || member.state === "failed" || member.state === "stopped" ? (
              <ChangeModel member={member} call={call} onDone={onRefresh} />
            ) : null}
            <HelperHooksSection
              threadId={member.id}
              call={call}
              lead={brief ? (nameOfId?.(brief.authorId) ?? "the agent") : "the agent"}
              name={nameOf(member)}
            />
          </>
        )}
        <Text style={st.section}>Cost and time</Text>
        <View style={st.kv}>
          <Text style={st.k}>Time</Text>
          <Text testID="crew-peek-time" style={st.v}>
            {timeOf(member, now)}
          </Text>
        </View>
        {member.costMicros > 0 ? (
          <View style={st.kv}>
            <Text style={st.k}>Cost</Text>
            <Text testID="crew-peek-cost" style={st.v}>
              {money(member.costMicros)}
            </Text>
          </View>
        ) : null}
        {member.tokensIn + member.tokensOut > 0 ? (
          <View style={st.kv}>
            <Text style={st.k}>Tokens</Text>
            <Text testID="crew-peek-tokens" style={st.v}>
              {tokens(member.tokensIn)} in · {tokens(member.tokensOut)} out
            </Text>
          </View>
        ) : null}
      </View>
      <View style={st.actions}>
        {own || tab === "compare" ? null : (
          <Pressable
            accessibilityRole="button"
            testID="crew-peek-open"
            onPress={() => onOpenChat(member.id)}
            style={st.pill}
          >
            <Text style={st.pillText}>Open chat</Text>
          </Pressable>
        )}
        {!own && endedBad && (member.runId === undefined || mayRetry) ? (
          <Pressable accessibilityRole="button" testID="crew-peek-retry" onPress={retry} style={st.pill}>
            <Text style={st.pillText}>Retry</Text>
          </Pressable>
        ) : null}
        {live && !own ? (
          <Pressable
            accessibilityRole="button"
            testID="crew-peek-stop"
            onPress={() => {
              void Promise.resolve(call("engine.stop", { threadId: member.id })).then(onRefresh, () => undefined);
            }}
            style={st.pill}
          >
            <Text style={st.pillText}>Stop</Text>
          </Pressable>
        ) : null}
      </View>
      {live && !own ? (
        <View style={st.ask}>
          <TextInput
            testID="crew-peek-ask"
            value={text}
            onChangeText={setText}
            onSubmitEditing={send}
            placeholder="Ask it something"
            placeholderTextColor="var(--ink-4)"
            style={st.input}
          />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send"
            testID="crew-peek-send"
            onPress={send}
            style={st.send}
          >
            <Text style={st.sendT}>↑</Text>
          </Pressable>
        </View>
      ) : null}
      {err ? (
        <Text testID="crew-peek-error" style={st.hint}>
          {err}
        </Text>
      ) : null}
    </View>
  );
}

const st = StyleSheet.create({
  tabs: {
    flexDirection: "row",
    gap: 2,
    marginTop: 6,
    marginBottom: 4,
    borderBottomWidth: 1,
    borderBottomColor: "var(--line)" as string,
  },
  tab: { height: 32, paddingHorizontal: 10, justifyContent: "center" },
  tabOn: { boxShadow: "inset 0 -2px 0 var(--ink)" } as object,
  tabText: { fontSize: 13, color: "var(--ink-3)" as string },
  tabTextOn: { color: "var(--ink)" as string },
  tabCount: { fontSize: 11, color: "var(--ink-4)" as string },
  page: { paddingHorizontal: 14, paddingBottom: 18, gap: 4 },
  title: { fontSize: 17, fontWeight: "600", color: "var(--ink)" as string, paddingTop: 8 },
  sub: { fontSize: 13, color: "var(--ink-3)" as string },
  bar: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 8 },
  label: { fontSize: 12.5, color: "var(--ink-3)" as string },
  pill: {
    height: 28,
    paddingHorizontal: 11,
    borderRadius: 9,
    justifyContent: "center",
    backgroundColor: "var(--hover)" as string,
  },
  pillText: { fontSize: 12.5, color: "var(--ink)" as string },
  section: { fontSize: 12, color: "var(--ink-3)" as string, marginTop: 14, marginBottom: 2 },
  sortOn: { color: "var(--ink)" as string, fontWeight: "600" },
  quiet: { height: 28, paddingHorizontal: 8, borderRadius: 8, justifyContent: "center" },
  quietText: { fontSize: 12.5, color: "var(--ink-2)" as string },
  card: {
    marginTop: 8,
    borderRadius: 14,
    overflow: "hidden",
    backgroundColor: "var(--raised)" as string,
    boxShadow: "inset 0 0 0 1px var(--line)",
  } as object,
  tlr: { flexDirection: "row", alignItems: "center", gap: 8, height: 28 },
  tln: { width: 52, fontSize: 13, color: "var(--ink-2)" as string },
  tlt: { width: 120, height: 9, borderRadius: 5, backgroundColor: "var(--hover)" as string, overflow: "hidden" },
  together: {
    marginTop: 8,
    padding: 10,
    borderRadius: 12,
    backgroundColor: "var(--accent-wash)" as string,
    fontSize: 13.5,
    color: "var(--ink)" as string,
  },
  kv: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: "var(--line)" as string,
  },
  k: { fontSize: 13.5, color: "var(--ink-2)" as string },
  v: { fontSize: 13.5, color: "var(--ink)" as string },
  tokbar: {
    flexDirection: "row",
    height: 7,
    borderRadius: 4,
    overflow: "hidden",
    backgroundColor: "var(--hover)" as string,
  },
  hint: { fontSize: 12, color: "var(--ink-3)" as string },
  listHead: { flexDirection: "row", alignItems: "baseline", justifyContent: "space-between", marginTop: 10 },
  row: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 7 },
  rowTitle: { fontSize: 13.5, color: "var(--ink)" as string },
  rowLine: { fontSize: 13, lineHeight: 18, color: "var(--ink-2)" as string },
  rowState: { fontSize: 12.5, color: "var(--ink-3)" as string },
  hidden: { display: "none" },
  keys: {
    marginTop: 16,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: "var(--line)" as string,
    fontSize: 12,
    color: "var(--ink-3)" as string,
  },
  back: { fontSize: 13, color: "var(--ink-3)" as string, paddingVertical: 6 },
  peekHead: { flexDirection: "row", alignItems: "center", gap: 12, marginVertical: 6 },
  peekName: { fontSize: 18, fontWeight: "600", color: "var(--ink)" as string },
  needs: {
    padding: 12,
    borderRadius: 14,
    gap: 4,
    backgroundColor: "color-mix(in srgb, var(--warn) 12%, var(--raised))" as string,
  },
  needsT: { fontSize: 14, fontWeight: "600", color: "var(--ink)" as string },
  brief: {
    padding: 12,
    borderRadius: 12,
    borderLeftWidth: 3,
    borderLeftColor: "var(--accent)" as string,
    backgroundColor: "var(--accent-wash)" as string,
  },
  briefText: { fontSize: 13.5, lineHeight: 20, color: "var(--ink)" as string },
  mono: { fontSize: 12, color: "var(--ink-2)" as string, fontFamily: "var(--mono)" as string },
  note: { paddingVertical: 6, gap: 1 },
  step: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 22 },
  stepDot: { width: 6, height: 6, borderRadius: 3, backgroundColor: "var(--ink-4)" as string },
  noteWho: { fontSize: 11.5, color: "var(--ink-3)" as string },
  actions: { flexDirection: "row", gap: 8, marginTop: 12 },
  ask: { flexDirection: "row", alignItems: "center", gap: 8, marginTop: 10 },
  input: {
    flex: 1,
    height: 36,
    paddingHorizontal: 12,
    borderRadius: 18,
    fontSize: 13.5,
    color: "var(--ink)" as string,
    backgroundColor: "var(--field)" as string,
  },
  send: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "var(--accent)" as string,
  },
  sendT: { fontSize: 16, color: "var(--accent-ink)" as string },
});
