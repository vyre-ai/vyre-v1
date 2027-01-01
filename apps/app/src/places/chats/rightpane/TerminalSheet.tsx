// A terminal, full screen (AGENT-COMPUTER-2026-11-13.md part B): pressing a terminal row in the Computer tab opens it over the chat. The screen is the terminal tab's own (live, scrollable);
// on the left is every terminal of the computer by owner, so another is one press away without closing. You watch until you take the keyboard with one deliberate press (the button, or Return on the screen;
// a letter only nudges): then the agent's commands wait, your keys go to the terminal and Esc goes with them. Give back returns it. Esc closes the sheet while you only watch; Cmd+Shift+. (or Close) closes it while you hold.
// Closing while you hold the keyboard hands it back, so a closed window never leaves the agent waiting.
import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactElement } from "react";
import { Platform, Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { belowPhone } from "../../../../../../ui/src/SidePane/layout.ts";
import { Overlay } from "../../../../../../ui/src/Overlay/index.tsx";
import { useEscapeLayer } from "../../../../../../ui/src/Overlay/escape.ts";
import { returnFocus } from "../../../../../../ui/src/Dialog/sheet-keys.ts";
import type { KeyDocument } from "../../../../../../ui/src/Dialog/sheet-keys.ts";
import type { TerminalData } from "../terminal/data.ts";
import { useOnline } from "../mounts/live.ts";
import { TerminalTab } from "../mounts/lazy-pages.tsx";
import { TmuxScreen } from "./TmuxScreen.tsx";
import type { Seat } from "./TmuxScreen.tsx";
import { Icon, TextButton } from "./parts.tsx";
import { Dot, GroupHead, SheetScrim, sheetFrame } from "./WorkParts.tsx";
import { folderWords, groupSessions, sessionTitle, sessionWords, terminalBar } from "./work-model.ts";
import type { WorkspaceSession } from "./work-model.ts";

const RAIL = 208;
/** How long a press on Take over stands on its own: two reads of the list (one every 5 seconds, workspace-data.ts) and their way here, because taking it again after a quiet end changes nothing in the list by itself. */
const TOOK_MS = 12_000;

export function TerminalSheet({
  data,
  agentName,
  asleep,
  watchOnly = true,
  sessions,
  start,
  me,
  nameOf,
  onClose,
  onDrawn,
  embedded = false,
}: {
  data: TerminalData;
  agentName: string;
  asleep: boolean;
  /** taking the keyboard is off: a watching view, no Take over and no bar of who is typing; true until the workspace answer says take-over is on, so a dead Take over is never drawn for a moment */ watchOnly?: boolean;
  sessions: readonly WorkspaceSession[];
  start: string;
  me?: string | undefined;
  nameOf?: ((id: string) => string) | undefined;
  onClose(): void;
  /** The screen drew (the computer is awake): the pane reads the computer's words again now. */
  onDrawn?(): void;
  /** Drawn inside the desk's terminal room: no window of its own, no title and no Close (the desk has them), no Esc layer; a keyboard you hold is given back when the room goes away. */
  embedded?: boolean;
}): ReactElement {
  const win = useWindowDimensions();
  const [sel, setSel] = useState(start);
  const selRef = useRef(sel);
  selRef.current = sel;
  const seats = useRef<Record<string, { lease: string; next: number } | undefined>>({});
  const narrow = belowPhone(win.width);
  const current0 = sessions.find((s) => s.terminalId === sel);
  // taking the keyboard: you hold it as soon as the server's answer comes, not at the next refresh of the list; keys pressed in between are kept, in order (the ref is set the instant Take over is pressed)
  const [took, setTook] = useState<string | null>(null);
  const takingRef = useRef(false);
  // handing it back is just as immediate: the list still says you hold it until its next refresh
  const [gave, setGave] = useState<string | null>(null);
  const [lost, setLost] = useState<string | null>(null);
  const mine =
    gave !== sel &&
    ((current0?.heldBy !== undefined && current0.heldBy === me) ||
      (took === sel && (current0?.heldBy === undefined || current0.heldBy === me)));
  // the local "I took it" bridges TOOK_MS, also after the list agreed: a list asked before the take-over can still come in later, and keys typed under it were lost. After that the server's word is the only one, so a hold that expired is seen as lost
  useEffect(() => {
    if (took === null) return undefined;
    const t = setTimeout(() => setTook(null), TOOK_MS);
    return () => clearTimeout(t);
  }, [took]);
  const wasMine = useRef(false);
  useEffect(() => {
    if (wasMine.current && !mine && gave !== sel) setLost(sel);
    if (mine) setLost(null);
    wasMine.current = mine;
  }, [mine, gave, sel]);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [nudge, setNudge] = useState(false);
  // the screen is tmux's own with colours and raw keys where the host has tmux; a host without it falls back to the line terminal
  const [lines, setLines] = useState<Record<string, true>>({});
  const [hiddenPrompt, setHiddenPrompt] = useState(false);
  // the first drawing of the screen ends a start; a connection that is down says Reconnecting and the lines stay
  const [drawn, setDrawn] = useState<Record<string, true>>({});
  const ready = drawn[sel] === true;
  const readyRef = useRef(ready);
  readyRef.current = ready;
  const setReady = (): void => setDrawn((m) => (m[sel] ? m : { ...m, [sel]: true }));
  const openedAt = useRef(Date.now());
  const drawnRef = useRef(onDrawn);
  drawnRef.current = onDrawn;
  useEffect(() => {
    if (ready) drawnRef.current?.();
  }, [ready]);
  const online = useOnline(data.connection);
  const [, tick] = useState(0);
  useEffect(() => {
    if (ready) return undefined;
    const i = setInterval(() => tick((n) => n + 1), 500);
    return () => clearInterval(i);
  }, [ready]);
  const [said, setSaid] = useState<string | null>(null);
  // Esc closes while you only watch; while you hold the keyboard it goes to the terminal
  const mineRef = useRef(false);
  mineRef.current = mine;
  const close = (): void => {
    if (sel) seats.current[sel] = undefined;
    if (mineRef.current && sel) void data.call("terminal.give_back", { terminalId: sel }).catch(() => undefined);
    onClose();
  };
  useEscapeLayer(!mine && !embedded, close);
  // the desk's terminal room goes away (another room, or the desk closes): the keyboard you hold goes back to the agent, so nothing is left waiting
  const selRef2 = useRef(sel);
  selRef2.current = sel;
  useEffect(
    () => () => {
      if (embedded && mineRef.current && selRef2.current)
        void data.call("terminal.give_back", { terminalId: selRef2.current }).catch(() => undefined);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [embedded],
  );
  // taking the keyboard puts it straight on the screen: the screen itself takes the focus when it is drawn with the keyboard on it (TmuxScreen, `keys`), so nothing here waits on a timer
  // the lease of the take-over and the number of the next batch of keys, per terminal: set by the take_over answer, advanced as batches are answered, asked again when the count is unknown
  const seat = useMemo(
    (): Seat => ({
      async get() {
        const id = selRef.current;
        const have = seats.current[id];
        if (have) return { lease: have.lease, seq: have.next };
        // holding it (the list says so) with no count here, or the count was lost: taking again is the holder's own renewal and answers the lease and the number
        const r = (await data.call("terminal.take_over", { terminalId: id })) as { lease?: string; nextSeq?: number };
        if (r.lease === undefined || r.nextSeq === undefined) return null;
        seats.current[id] = { lease: r.lease, next: r.nextSeq };
        return { lease: r.lease, seq: r.nextSeq };
      },
      advance(seq) {
        const id = selRef.current;
        const have = seats.current[id];
        if (have && have.next === seq) have.next = seq + 1;
      },
      reset() {
        seats.current[selRef.current] = undefined;
      },
    }),
    // data.call is stable for the life of the sheet; the selected terminal is read through the ref
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const take = (): void => {
    if (takingRef.current) return;
    takingRef.current = true;
    setBusy(true);
    setAsking(false);
    // the pressed button goes away: the cursor goes to the screen now, so what is typed before the answer is kept and sent
    frame.current?.querySelector?.<HTMLElement>('[data-testid="terminal-screen"]')?.focus();
    void data
      .call("terminal.take_over", { terminalId: sel })
      .then((r) => {
        const got = r as { lease?: string; nextSeq?: number } | undefined;
        seats.current[sel] =
          got?.lease !== undefined && got.nextSeq !== undefined ? { lease: got.lease, next: got.nextSeq } : undefined;
        setGave(null);
        setTook(sel);
      })
      .catch((e: unknown) => {
        takingRef.current = false;
        setSaid(e instanceof Error && e.message ? e.message : "That did not work. Try again.");
      })
      .finally(() => setBusy(false));
  };
  // "taking" ends when the keyboard is drawn as yours (until then keys are kept), never earlier: no key falls between the answer and the next render
  useEffect(() => {
    if (mine) takingRef.current = false;
  }, [mine]);
  // a terminal that ended: a new tab of the same computer in its place
  const newTab = (): void => {
    const agentId = data.agent?.agentId;
    if (!agentId) return;
    setBusy(true);
    void (
      data.call("terminal.open", { host: "agent_computer", agentId, idempotencyKey: data.newKey() }) as Promise<{
        terminal: { terminalId: string };
      }>
    )
      .then((o) => setSel(o.terminal.terminalId))
      .catch((e: unknown) => setSaid(e instanceof Error && e.message ? e.message : "That did not work. Try again."))
      .finally(() => setBusy(false));
  };
  const give = (): void => {
    seats.current[sel] = undefined;
    setBusy(true);
    setTook(null);
    setGave(sel);
    void data
      .call("terminal.give_back", { terminalId: sel })
      .catch((e: unknown) => setSaid(e instanceof Error && e.message ? e.message : "That did not work. Try again."))
      .finally(() => setBusy(false));
  };
  // the sheet takes the focus from what opened it: that button sits behind the sheet, and it would take the next Return for itself
  const frame = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (Platform.OS !== "web" || embedded) return undefined;
    const doc = (globalThis as { document?: KeyDocument }).document;
    if (!doc) return undefined;
    const back = returnFocus(doc);
    frame.current?.focus?.(); // a drawn page without focus (the small tests) has nothing to move
    return back;
  }, [embedded]);
  // keys: Return takes the keyboard (deliberate, one key); a letter while you watch only nudges; Cmd+Shift+. closes while you hold
  useEffect(() => {
    if (Platform.OS !== "web") return undefined;
    const doc = (globalThis as { document?: Document }).document;
    if (!doc) return undefined;
    const onKey = (e: KeyboardEvent): void => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key === ".") {
        e.preventDefault();
        close();
        return;
      }
      if (mineRef.current || takingRef.current || e.metaKey || e.ctrlKey || e.altKey) return;
      if (!watchOnly && readyRef.current && e.key === "Enter" && current0?.heldBy === undefined && current0?.state !== "exited") {
        e.preventDefault();
        take();
      } else if (!watchOnly && e.key.length === 1) {
        setNudge(true);
        setTimeout(() => setNudge(false), 1000);
      }
    };
    doc.addEventListener("keydown", onKey);
    return () => doc.removeEventListener("keydown", onKey);
    // take and close read the latest state through refs and the selected terminal
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sel, current0?.heldBy, current0?.state, watchOnly]);
  // inside the sheet a terminal opened from the tab replaces the one shown; closing the tab closes the sheet
  const inner = useMemo<TerminalData>(
    () => ({ ...data, nav: { ...data.nav, openTerminal: (t: string) => setSel(t), closeTab: onClose } }),
    [data, onClose],
  );
  // a terminal that left the list (it ended) keeps the name and owner it had
  const seen = useRef<Record<string, WorkspaceSession>>({});
  if (current0) seen.current[sel] = current0;
  const current = current0 ?? seen.current[sel];
  // the list learns an exit late (it is patched by events, and an exit is none): the open sheet asks the terminal's own state and treats "exited" or "not found" as ended
  const [goneSel, setGoneSel] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    const ask = async (): Promise<void> => {
      try {
        const r = (await data.call("terminal.status", { terminalIds: [sel] })) as { rows?: Array<{ state?: string }> };
        if (live && (r.rows?.length === 0 || r.rows?.[0]?.state === "exited")) setGoneSel(sel);
      } catch (e) {
        if (live && String((e as { code?: unknown } | null)?.code).endsWith("not_found")) setGoneSel(sel);
      }
    };
    const t = setInterval(() => void ask(), 1500);
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [data, sel]);
  const ended = current0 === undefined || goneSel === sel;
  const groups = groupSessions(sessions, agentName, { me, nameOf });
  const w = current ? sessionWords(current, asleep, { me, nameOf }) : { word: "", dot: "idle" as const };
  const owner =
    current?.owner?.kind === "helper"
      ? `${current.owner.name ?? "A helper"}, ${agentName}'s helper`
      : current?.owner?.kind === "person"
        ? current.ownerId !== undefined && current.ownerId === me
          ? "Your tab"
          : `${(current.ownerId !== undefined ? nameOf?.(current.ownerId) : undefined) ?? current.owner.name ?? "Someone"}'s tab`
        : `${agentName}'s terminal`;
  // the folder is said here, in the opened terminal's header, and not on the row in the list (indicators, not words)
  const folder = folderWords(current?.cwd, false);
  const holder = current?.heldBy;
  const hn = holder !== undefined && holder !== me ? (nameOf?.(holder) ?? "Someone") : "";
  const bar = terminalBar({
    agentName,
    // a terminal that left the list has ended (the list holds the live ones): its last lines stay and the bar says so
    known: true,
    state: ended ? "exited" : (current?.state ?? "exited"),
    asleep,
    ready,
    online,
    mine,
    ...(holder !== undefined && !mine ? { otherHolds: hn } : {}),
    asking,
    hidden: hiddenPrompt,
    lost: lost === sel,
    watchOnly,
    said,
    startedMs: Date.now() - openedAt.current,
  });
  // a letter while you only watch: the way to type is said, also where the bar has no second line of its own (a narrow window, or a keyboard that went back)
  const hint = nudge && (bar.action === "take" || bar.action === "ask");
  const content = (
    <>
      <View style={[st.head, narrow && st.headNarrow]}>
        {embedded ? null : <Icon name="terminal" size={16} color="var(--ink-2)" />}
        {embedded ? null : (
          <Text style={st.title} numberOfLines={1}>
            {current ? sessionTitle(current) : "Terminal"}
          </Text>
        )}
        {embedded ? null : (
          <Text style={st.sub} numberOfLines={1}>
            {folder ? `${owner} \u00b7 ${folder}` : owner}
          </Text>
        )}
        <View style={{ flex: 1 }} />
        {narrow && !embedded ? <TextButton label="Close" onPress={close} testID="terminal-popup-close" /> : null}
        {watchOnly && !bar.title && !bar.action ? null : (
          <View
            testID="terminal-popup-bar"
            style={[
              st.bar,
              narrow && st.barFull,
              bar.tone === "wait" && st.barWait,
              bar.tone === "bad" && st.barBad,
              bar.tone === "mine" && st.barMine,
            ]}
          >
            {bar.title ? (
              <Text style={st.barBold} numberOfLines={narrow ? undefined : 1}>
                {bar.title}
              </Text>
            ) : null}
            {hint || (bar.note && (!narrow || bar.action === null)) ? (
              <Text style={[st.barNote, hint && st.barNudge]} numberOfLines={narrow ? undefined : 1}>
                {hint ? "Press Take over to type." : bar.note}
              </Text>
            ) : null}
            {bar.action === "take" ? (
              <TextButton label="Take over" primary disabled={busy} onPress={take} testID="terminal-take" />
            ) : null}
            {bar.action === "ask" ? (
              <TextButton
                label="Take over"
                primary
                disabled={busy}
                onPress={() => setAsking(true)}
                testID="terminal-take"
              />
            ) : null}
            {bar.action === "confirm" ? (
              <>
                <TextButton label="Cancel" onPress={() => setAsking(false)} testID="terminal-take-cancel" />
                <TextButton label="Take over" primary disabled={busy} onPress={take} testID="terminal-take-confirm" />
              </>
            ) : null}
            {bar.action === "newtab" ? (
              <TextButton label="New tab" primary disabled={busy} onPress={newTab} testID="terminal-newtab" />
            ) : null}
            {bar.action === "give" ? (
              <TextButton label="Give back" primary disabled={busy} onPress={give} testID="terminal-give" />
            ) : null}
          </View>
        )}
        {mine && !narrow ? <Text style={st.chord}>{"\u2318\u21E7. closes"}</Text> : null}
        {narrow || embedded ? null : <TextButton label="Close" onPress={close} testID="terminal-popup-close" />}
      </View>
      <View style={[st.body, narrow && { flexDirection: "column" }]}>
        {sessions.length > 1 ? (
          <View testID="terminal-rail" accessibilityRole="tablist" style={[st.rail, narrow && st.railTop]}>
            {/* ui-rows-lint: not a list (the rail groups terminal tabs under an agent or person name; the groups are containers) */}
            {groups.map((g) => (
              <View key={g.key}>
                <GroupHead name={g.name} tag={g.tag} agent={g.kind !== "person"} />
                {/* ui-rows-lint: not a list (the terminal sessions are tabs of a tablist, not list rows) */}
                {g.rows.map((s) => {
                  const x = sessionWords(s, asleep);
                  const on = s.terminalId === sel;
                  return (
                    <Pressable
                      key={s.terminalId ?? s.name}
                      accessibilityRole="tab"
                      accessibilityLabel={`${s.name}, ${x.word}`}
                      accessibilityState={{ selected: on }}
                      testID={`rail-${s.name}`}
                      onPress={() => (s.terminalId ? setSel(s.terminalId) : undefined)}
                      style={[st.tab, on && st.tabOn]}
                    >
                      <Dot tone={x.dot} />
                      <Text style={st.tabText} numberOfLines={1}>
                        {sessionTitle(s)}
                      </Text>
                    </Pressable>
                  );
                })}
              </View>
            ))}
          </View>
        ) : null}
        <View testID="terminal-popup-screen" style={st.screen}>
          {lines[sel] ? (
            <TerminalTab key={sel} data={inner} terminalId={sel} readonly={!mine} />
          ) : ended && !ready ? (
            // a terminal that ended before anything of it was drawn has no screen to show: say so, with the one way on
            <View testID="terminal-ended" style={st.endedBody}>
              <Text style={st.endedTitle}>This terminal ended</Text>
              {data.agent?.agentId ? (
                <TextButton label="New terminal" primary disabled={busy} onPress={newTab} testID="terminal-ended-new" />
              ) : null}
            </View>
          ) : (
            <TmuxScreen
              key={sel}
              call={data.call}
              terminalId={sel}
              keys={mine && !ended && ready}
              taking={takingRef}
              seat={seat}
              newKey={data.newKey}
              spaceUrl={data.spaceUrl}
              onSaid={setSaid}
              onHidden={(h) => {
                setHiddenPrompt(h);
                setReady();
              }}
              onUnsupported={() => {
                // the line terminal draws what the host has at once: the start is over, whatever the workspace read still says
                setReady();
                setLines((m) => ({ ...m, [sel]: true }));
              }}
            />
          )}
        </View>
      </View>
    </>
  );
  if (embedded)
    return (
      <View testID="terminal-popup" accessibilityLabel={owner} style={st.fill}>
        {content}
      </View>
    );
  return (
    <Overlay>
      <SheetScrim windowWidth={win.width} />
      <View
        ref={frame as never}
        tabIndex={-1}
        testID="terminal-popup"
        role="dialog"
        aria-modal
        accessibilityLabel={owner}
        style={[st.veil, sheetFrame(win.width) as never]}
      >
        {content}
      </View>
    </Overlay>
  );
}

const st = StyleSheet.create({
  fill: { flex: 1, minHeight: 0 },
  veil: {
    outlineWidth: 0,
    position: "fixed" as never,
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 99998,
    backgroundColor: "var(--win)" as string,
  },
  head: {
    height: 52,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: "var(--line-2)" as string,
  },
  title: { fontSize: 14, fontWeight: "600", color: "var(--ink)" as string, flexShrink: 0, maxWidth: 220 },
  sub: { fontSize: 12.5, color: "var(--ink-3)" as string, flexShrink: 1 },
  word: { fontSize: 12.5, color: "var(--ink-3)" as string },
  headNarrow: { height: "auto" as unknown as number, minHeight: 52, flexWrap: "wrap", paddingVertical: 8, rowGap: 8 },
  chord: { fontSize: 11.5, color: "var(--ink-4)" as string, flexShrink: 0 },
  bar: {
    minHeight: 34,
    flexShrink: 1,
    flexGrow: 0,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    borderRadius: 9,
    backgroundColor: "var(--sunk)" as string,
  },
  barFull: { width: "100%" as unknown as number, flexShrink: 0, paddingVertical: 6 },
  barWait: { backgroundColor: "var(--warn-soft, var(--sunk))" as string },
  barBad: { backgroundColor: "var(--danger-soft, var(--sunk))" as string },
  barMine: { backgroundColor: "var(--accent-soft, var(--sunk))" as string },
  barBold: { fontSize: 13, fontWeight: "600", color: "var(--ink)" as string, flexShrink: 1 },
  barNote: { fontSize: 12.5, color: "var(--ink-3)" as string, flexShrink: 1 },
  barNudge: { color: "var(--ink)" as string },
  body: { flex: 1, minHeight: 0, flexDirection: "row" },
  rail: { width: RAIL, paddingVertical: 8, borderRightWidth: 1, borderRightColor: "var(--line-2)" as string },
  railTop: {
    width: "100%" as unknown as number,
    borderRightWidth: 0,
    borderBottomWidth: 1,
    borderBottomColor: "var(--line-2)" as string,
    maxHeight: 160,
  },
  tab: {
    height: 30,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 24,
    marginHorizontal: 8,
    borderRadius: 7,
  },
  tabOn: { backgroundColor: "var(--sel)" as string },
  tabText: { fontSize: 13, color: "var(--ink)" as string, flexShrink: 1 },
  screen: { flex: 1, minWidth: 0, minHeight: 0 },
  endedBody: { flex: 1, alignItems: "center", justifyContent: "center", gap: 12 },
  endedTitle: { fontSize: 14, color: "var(--ink-2)" as string },
});
