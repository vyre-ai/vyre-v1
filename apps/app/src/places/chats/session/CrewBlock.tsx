// The crew in a long session (prototype t-session): one compact block instead of a card per helper. A header with how many and how they stand, then one 36 px row per helper: a face, its name, what it was asked, one
// word of status and a clock. A row opens in place to the helper's last three steps; its name opens the helper's pane. Same data and the same test ids as the crew strip (crew/strip.tsx), no rings and no boxes.
import { createElement, useEffect, useRef, useState } from "react";
import type { ReactElement } from "react";
import { Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { Avatar } from "../../../../../../ui/src/Avatar/index.tsx";
import { Row } from "../../../../../../ui/src/Row/index.tsx";
import { injectCss } from "../../../../../../ui/src/theme/css.ts";
import { Glyph } from "../conversation/parts.tsx";
import { stepsOf } from "../crew/pane.tsx";
import type { HelperStep } from "../crew/pane.tsx";
import { stripTone, faceSeed } from "../crew/model.ts";
import type { CrewMember, CrewTotals } from "../crew/model.ts";
import { useNow } from "../crew/strip.tsx";
import { toRunView } from "../crew/run-view.ts";
import type { RunView } from "../crew/run-view.ts";
import type { RunNode } from "../crew/run/model.ts";
import { pressableMoves } from "../tasks/moves.ts";
import type { MoveTask } from "../tasks/moves.ts";
import { CrewTiles } from "./CrewTiles.tsx";
import { durationWords } from "../../../../../../lib/duration.ts";
import type { Call } from "../crew/status.ts";

const web = Platform.OS === "web";
const CSS = [
  "@keyframes vy-cb-spin{to{transform:rotate(360deg)}}",
  ".vy-cb-spin{width:10px;height:10px;border-radius:50%;border:1.5px solid var(--accent);border-right-color:transparent;animation:vy-cb-spin 1s linear infinite;display:inline-block;flex:none}",
  "@media (prefers-reduced-motion:reduce){.vy-cb-spin{animation:none}}",
].join("\n");

/** The header's one line: how many, who needs you, how long, in the app's duration words (never a clock). */
export function blockTitle(t: CrewTotals): string {
  if (t.members === 0) return "";
  const tail = t.elapsedMs > 0 ? ` · ${durationWords(t.elapsedMs)}` : "";
  if (t.working === 0 && t.needsYou === 0)
    return `${t.done} of ${t.members} done${t.failed > 0 ? ` · ${t.failed} failed` : ""}${t.stopped > 0 ? ` · ${t.stopped} stopped` : ""}${tail}`;
  return `${t.members === 1 ? "1 helper" : `${t.members} helpers`} · ${t.needsYou > 0 ? `${t.needsYou} needs you` : "working"}${tail}`;
}

/** What a row says on the right: one word. A spinner only while it works. */
export const statusWord = (s: CrewMember["state"]): string =>
  s === "working"
    ? "Working"
    : s === "needs_you"
      ? "Waiting on you"
      : s === "done"
        ? "Done"
        : s === "failed"
          ? "Failed"
          : "Stopped";

/** Who the row is: the helper's name and, beside it, what it was asked (when that is not the same words). */
export function whoOf(m: Pick<CrewMember, "name" | "title">): { name: string; task: string } {
  const name = m.name && m.name !== "" ? m.name : m.title;
  return { name, task: name === m.title ? "" : m.title };
}

/** The last three steps of a helper, read from its own chat while its row is open. */
export function useLastSteps(
  call: Call | undefined,
  member: Pick<CrewMember, "id" | "state">,
  open: boolean,
): HelperStep[] {
  const [steps, setSteps] = useState<HelperStep[]>([]);
  const live = member.state === "working" || member.state === "needs_you";
  useEffect(() => {
    if (!open || !call) return undefined;
    let dead = false;
    let retry: ReturnType<typeof setTimeout> | undefined;
    // a finished helper is read once; a read that fails (a busy server) is tried again, a few times, so the row is never left without its steps for good
    const read = (tries = 0): void => {
      void Promise.resolve(call("chat.messages.list", { threadId: member.id })).then(
        (r) => {
          if (dead) return;
          setSteps(
            stepsOf(
              (
                (
                  r as
                    | {
                        messages?: Array<{
                          blocks: Array<{ id: string; type: string; data?: unknown; state?: string }>;
                        }>;
                      }
                    | undefined
                )?.messages ?? []
              ).flatMap((m) => m.blocks),
            ).slice(-3),
          );
        },
        () => {
          if (!dead && !live && tries < 4) {
            retry = setTimeout(() => read(tries + 1), 1500 * (tries + 1));
            (retry as { unref?: () => void }).unref?.();
          }
        },
      );
    };
    read();
    const t = live ? setInterval(read, 2500) : undefined;
    (t as { unref?: () => void } | undefined)?.unref?.();
    return () => {
      dead = true;
      if (t) clearInterval(t);
      if (retry) clearTimeout(retry);
    };
  }, [call, member.id, live, open]);
  return steps;
}

function HelperRow({
  m,
  r,
  now,
  call,
  selected,
  onPeek,
  onRetry,
}: {
  m: CrewMember;
  /** The same piece of work as the tile reads it: what the runtime knows (waiting for another, ended before it started) over the member. */
  r: RunView;
  now: number;
  call: Call | undefined;
  selected: boolean;
  onPeek: (m: CrewMember) => void;
  onRetry?: ((m: CrewMember) => void) | undefined;
}): ReactElement {
  const [open, setOpen] = useState(false);
  const id = `crew-chip-${m.id}`;
  const { name, task } = whoOf(m);
  // a subagent the engine started in its own turn has no chat to read steps from: its steps come with the row
  const own = m.kind === "subagent";
  const steps = useLastSteps(call, m, open && !own);
  const waiting = r.dependsLine !== undefined;
  const canRetry = (r.state === "failed" || r.state === "stopped") && r.blocked !== true && onRetry !== undefined;
  const last = r.state === "working" || r.state === "needs_you" ? m.step : (r.lines[0] ?? m.found);
  return (
    <View testID={id} {...(web ? { dataSet: { state: r.state } } : {})}>
      <Row
        id={`${id}-toggle`}
        title={name}
        {...(waiting ? { note: r.dependsLine } : {})}
        onPress={() => setOpen((o) => !o)}
        leading={
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={`Open ${name}`}
            testID={`${id}-name`}
            onPress={() => onPeek(m)}
            style={st.face}
          >
            <Avatar name={name} seedId={faceSeed(m)} kind="agent" size={20} />
          </Pressable>
        }
        trailing={
          <View style={st.trail}>
            {waiting ? null : task !== "" ? (
              <Text numberOfLines={1} testID={`${id}-role`} style={st.task}>
                {task}
              </Text>
            ) : null}
            {r.state === "working" && !waiting && web
              ? createElement("span", { className: "vy-cb-spin", "aria-hidden": true, title: "Working" })
              : null}
            <Text testID={`${id}-state`} style={[st.statusText, r.state === "needs_you" && st.wait]}>
              {waiting ? "Waiting" : statusWord(r.state)}
            </Text>
            {canRetry ? (
              <Pressable accessibilityRole="button" testID={`${id}-retry`} onPress={() => onRetry!(m)} style={st.retry}>
                <Text style={st.retryText}>Retry</Text>
              </Pressable>
            ) : (
              <Text testID={`${id}-time`} style={st.time}>
                {r.state === "working" && !waiting && r.blocked !== true
                  ? durationWords(Math.max(r.elapsedMs, now - r.startedAt))
                  : ""}
              </Text>
            )}
          </View>
        }
        selected={selected}
      />
      {open ? (
        <View testID={`${id}-steps`} style={st.steps}>
          {own && (m.steps?.length ?? 0) > 0 ? (
            (m.steps ?? []).slice(-3).map((x, i) => <Row key={`${i}-${x}`} id={`${id}-step-${i}`} title={x} inert />)
          ) : steps.length > 0 ? (
            steps.map((x) => (
              <Row key={x.id} id={`${id}-step-${x.id}`} title={`${x.title}${x.sub ? ` · ${x.sub}` : ""}`} inert />
            ))
          ) : last ? (
            <Text numberOfLines={1} testID={`${id}-line`} style={st.step}>
              {last}
            </Text>
          ) : (
            <Text style={st.step}>{r.state === "working" && !waiting ? "Getting started" : "No steps kept"}</Text>
          )}
          {(steps.length > 0 || own) && r.state === "done" && m.found ? (
            <Text numberOfLines={2} testID={`${id}-line`} style={[st.step, st.found]}>
              {m.found}
            </Text>
          ) : null}
          <Pressable accessibilityRole="link" testID={`${id}-open`} onPress={() => onPeek(m)}>
            <Text style={st.open}>Open in the pane</Text>
          </Pressable>
        </View>
      ) : null}
    </View>
  );
}

export function CrewBlock({
  members,
  totals,
  call,
  selectedId,
  merge,
  onPeek,
  onStopAll,
  onOpenPane,
  onRetry,
  view: viewProp = "auto",
  width,
  meId,
  onAnswered,
  nodes,
  retryMs = 3000,
}: {
  /** The runtime's nodes of this chat: what each helper is on, which look stuck, which wait for another. */
  nodes?: readonly RunNode[] | undefined;
  /** How long before a held request whose permission could not be read is read again (a test shortens it). */
  retryMs?: number;
  /** The person looking: who may answer a held request is read for them. */
  meId?: string | undefined;
  /** A held request was answered here: the crew is read again. */
  onAnswered?: (() => void) | undefined;
  /** The width of the column when the caller knows it (else this block measures itself). */
  width?: number;
  /** auto: side by side while two or more work and the column is wide, rows otherwise. */
  view?: "auto" | "tiles" | "rows";
  members: readonly CrewMember[];
  totals: CrewTotals;
  call?: Call | undefined;
  selectedId?: string | null | undefined;
  merge?: { state: "working" | "ready" | "merged"; onReview(): void; onMerge(): void } | undefined;
  onPeek: (m: CrewMember) => void;
  onStopAll?: (() => void) | undefined;
  onOpenPane?: (() => void) | undefined;
  onRetry?: ((m: CrewMember) => void) | undefined;
}): ReactElement | null {
  const live = totals.working + totals.needsYou > 0;
  const now = useNow(live);
  const [reviewed, setReviewed] = useState(false);
  const [picked, setPicked] = useState<"tiles" | "rows" | null>(null);
  // Allow and Deny pressed inside a tile: what was answered for which HELD REQUEST (not which helper: the same helper can hold another request later), so a second press cannot answer twice and a failure can be tried again
  const [decided, setDecided] = useState<Record<string, "approve" | "reject" | "failed">>({});
  const inFlight = useRef(new Set<string>());
  // who may answer which held request, read the way the chat card reads it (the task and the moves this person has on it). A read that fails is never kept as "no": nothing shows, and it is read again
  const [mayByTask, setMayByTask] = useState<Record<string, { approve: boolean; reject: boolean }>>({});
  const holds = members.flatMap((m) => {
    const t = toRunView(m).holdTaskId;
    return t !== undefined ? [{ id: m.id, task: t }] : [];
  });
  // read again whenever a request appears or goes, a helper changes state (it was answered elsewhere, it was reassigned), or the person or the way to ask changes
  const readKey = members.map((m) => `${m.id}:${m.state}:${toRunView(m).holdTaskId ?? ""}`).join("|");
  useEffect(() => {
    if (!call || !meId) return undefined;
    let dead = false;
    const timers: Array<ReturnType<typeof setTimeout>> = [];
    const read = (task: string): void => {
      void Promise.resolve(call("tasks.get", { taskId: task })).then(
        (o) => {
          const t = (o as { task?: MoveTask } | null)?.task;
          const keys = new Set(t ? pressableMoves(t, meId).map((x) => x.key) : []);
          if (!dead)
            setMayByTask((x) => ({ ...x, [task]: { approve: keys.has("approve"), reject: keys.has("reject") } }));
        },
        () => {
          if (dead) return;
          setMayByTask((x) => {
            const { [task]: _gone, ...rest } = x;
            return rest;
          });
          const t = setTimeout(() => read(task), retryMs);
          (t as { unref?: () => void }).unref?.();
          timers.push(t);
        },
      );
    };
    for (const h of holds) read(h.task);
    return () => {
      dead = true;
      timers.forEach(clearTimeout);
    };
  }, [readKey, call, meId]); // eslint-disable-line react-hooks/exhaustive-deps
  const mayAnswer = Object.fromEntries(holds.flatMap((h) => (mayByTask[h.task] ? [[h.id, mayByTask[h.task]!]] : [])));
  // the width of this block's own column; the window's until it has been measured (the pane beside the chat narrows it)
  const winW = useWindowDimensions().width;
  const [colW, setColW] = useState<number | null>(null);
  const wide = (width ?? colW ?? winW) >= 600;
  if (members.length === 0) return null;
  const auto = live && members.length >= 2 && wide ? "tiles" : "rows";
  const want = picked ?? (viewProp === "auto" ? auto : viewProp);
  const shown: "tiles" | "rows" = want === "tiles" && wide && members.length >= 2 ? "tiles" : "rows";
  if (web) injectCss((globalThis as { document?: Parameters<typeof injectCss>[0] }).document, "vyre-crew-block", CSS);
  const tone = stripTone(totals);
  return (
    <View
      testID="crew-strip"
      accessibilityRole="summary"
      {...(web ? { dataSet: { tone } } : {})}
      style={st.block}
      onLayout={(e) => setColW(e.nativeEvent.layout.width)}
    >
      <View style={st.head}>
        <Text style={st.headLead}>Crew</Text>
        <Text numberOfLines={1} testID="crew-strip-title" style={st.headMeta}>
          {blockTitle(totals)}
        </Text>
        {merge && merge.state === "ready" ? (
          <>
            {reviewed ? (
              <Text testID="crew-strip-reviewed" style={st.action}>
                Reviewed
              </Text>
            ) : (
              <Pressable
                accessibilityRole="button"
                testID="crew-strip-review"
                onPress={() => {
                  setReviewed(true);
                  merge.onReview();
                }}
              >
                <Text style={st.action}>Review all</Text>
              </Pressable>
            )}
            <Pressable accessibilityRole="button" testID="crew-strip-merge" onPress={merge.onMerge}>
              <Text style={[st.action, reviewed && st.primary]}>Merge</Text>
            </Pressable>
          </>
        ) : null}
        {merge && merge.state === "merged" ? (
          <Text testID="crew-strip-merged" style={st.action}>
            Merged
          </Text>
        ) : null}
        {wide && members.length >= 2 ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={shown === "tiles" ? "Show as rows" : "Show side by side"}
            accessibilityState={{ selected: shown === "tiles" }}
            testID="crew-strip-view"
            onPress={() => setPicked(shown === "tiles" ? "rows" : "tiles")}
            style={st.pane}
          >
            <Glyph name={shown === "tiles" ? "rows" : "tiles"} size={14} />
          </Pressable>
        ) : null}
        {live && onStopAll ? (
          <Pressable accessibilityRole="button" testID="crew-strip-stop-all" onPress={onStopAll}>
            <Text style={st.action}>Stop all</Text>
          </Pressable>
        ) : null}
        {onOpenPane ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Open Crew"
            testID="crew-strip-pane"
            onPress={onOpenPane}
            style={st.pane}
          >
            <Glyph name="pane" size={14} />
          </Pressable>
        ) : null}
      </View>
      {shown === "tiles" ? (
        <CrewTiles
          runs={members.map((m) => toRunView(m, nodes))}
          now={now}
          selectedId={selectedId}
          onPress={(id) => {
            const m = members.find((x) => x.id === id);
            if (m) onPeek(m);
          }}
          onRetry={
            onRetry
              ? (id) => {
                  const m = members.find((x) => x.id === id);
                  if (m) onRetry(m);
                }
              : undefined
          }
          decided={decided}
          may={mayAnswer}
          onDecide={
            call && meId
              ? (task, verdict, note) => {
                  // the tile names its own request: nothing is looked up again, so another helper's request can never be answered by mistake; one answer in flight per request
                  if (inFlight.current.has(task) || decided[task] === "approve" || decided[task] === "reject") return;
                  inFlight.current.add(task);
                  setDecided((d) => ({ ...d, [task]: verdict }));
                  // the held request is a task that carries Allow and Deny: answered where the chat card answers it
                  void Promise.resolve(
                    call("tasks.act", { taskId: task, action: verdict, ...(note ? { note } : {}) }),
                  ).then(
                    () => {
                      inFlight.current.delete(task);
                      // answered: the view of who may answer it is dropped and the crew is read again
                      setMayByTask((x) => {
                        const { [task]: _gone, ...rest } = x;
                        return rest;
                      });
                      onAnswered?.();
                    },
                    () => {
                      inFlight.current.delete(task);
                      setDecided((d) => ({ ...d, [task]: "failed" }));
                    },
                  );
                }
              : undefined
          }
        />
      ) : null}
      {/* ui-rows-lint: not a list (the rows of one crew block: a face, a name, what it was asked, a status and a clock, drawn together as the prototype t-session shows them) */}
      {shown === "rows" &&
        members.map((m) => (
          <HelperRow
            key={m.id}
            m={m}
            r={toRunView(m, nodes)}
            now={now}
            call={call}
            selected={selectedId === m.id}
            onPeek={onPeek}
            onRetry={onRetry}
          />
        ))}
    </View>
  );
}

const st = StyleSheet.create({
  block: { marginVertical: 12, maxWidth: 660 },
  head: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 32, marginBottom: 4 },
  headLead: { fontSize: 13, fontWeight: "600", color: "var(--ink-2)" as string },
  headMeta: { flex: 1, minWidth: 0, fontSize: 12, color: "var(--ink-3)" as string },
  action: { fontSize: 12, color: "var(--ink-3)" as string },
  primary: { color: "var(--accent)" as string, fontWeight: "600" },
  pane: { height: 24, paddingHorizontal: 4, justifyContent: "center" },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 36,
    paddingHorizontal: 8,
    marginHorizontal: -8,
    borderRadius: 12,
  },
  hover: { backgroundColor: "var(--hover)" as string },
  face: { marginRight: 10 },
  name: { fontSize: 14, fontWeight: "600", color: "var(--ink)" as string },
  task: { flex: 1, minWidth: 0, fontSize: 13, color: "var(--ink-3)" as string },
  trail: { flexDirection: "row", alignItems: "center", gap: 8 },
  status: { flexDirection: "row", alignItems: "center", gap: 6 },
  statusText: { fontSize: 12, color: "var(--ink-3)" as string },
  wait: { color: "var(--warn)" as string },
  time: {
    minWidth: 40,
    textAlign: "right",
    fontSize: 12,
    color: "var(--ink-4)" as string,
    fontVariant: ["tabular-nums"],
  },
  retry: { height: 24, paddingHorizontal: 8, borderRadius: 12, justifyContent: "center" },
  retryText: { fontSize: 12, fontWeight: "600", color: "var(--ink)" as string },
  steps: { gap: 4, marginLeft: 20, marginTop: 4, marginBottom: 8 },
  step: { fontSize: 13, lineHeight: 20, color: "var(--ink-2)" as string },
  found: { color: "var(--ink)" as string },
  open: { fontSize: 12, color: "var(--accent)" as string, marginTop: 4 },
});
