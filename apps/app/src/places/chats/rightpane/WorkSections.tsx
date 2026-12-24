// Right pane > Computer as drawn (AGENT-COMPUTER-2026-11-13.md part A): Terminals (every terminal of the agent's computer, its helpers' and people's tabs, each a row that opens full screen; the agent's own is
// already open, nothing to attach), Browser (one live picture that opens the browser full screen; Take over lives there), and what it is signed in to. Nothing to set up. The logic is in work-model.ts.
import { useEffect, useState } from "react";
import type { ReactElement } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import type { MenuEntry } from "../../../../../../ui/src/Menu/index.tsx";
import type { VirtualWindow } from "../../../../../../ui/src/VirtualList/index.tsx";
import { reasonOf } from "./actions.ts";
import type { PaneDeps } from "./actions.ts";
import { usePaneData, useOnline } from "./data.tsx";
import { GATE, allows, useOptionalShellRuntime } from "../../../shell/providers/runtime.tsx";
import { dayMonth } from "./model.ts";
import { Icon, LeadIcon, PaneList, TextButton } from "./parts.tsx";
import type { Entry } from "./parts.tsx";
import { deskOpen, useDesk } from "./desk-store.ts";
import { barOf } from "./BrowserSheet.tsx";
import { BrowserNotStarted, useSetup } from "./BrowserNotStarted.tsx";
import { TerminalSheet } from "./TerminalSheet.tsx";
import { NO_COMPUTER_LINE, noComputerFor } from "./TerminalPaneTab.tsx";
import { PreviewImage } from "./PreviewImage.tsx";
import { useWhenText } from "../../../../../../ui/src/Time/index.tsx";
import { Dot, GroupHead, SectionHead } from "./WorkParts.tsx";
import {
  browserHead,
  groupSessions,
  jobWords,
  olderDesktopMenu,
  sessionTitle,
  sessionWords,
  sharedWait,
  terminalsHead,
  whoseSide,
} from "./work-model.ts";
import { closingWords } from "./open-words.ts";
import type { BrowserData, BrowserView, WorkspaceData, WorkspaceView } from "./work-model.ts";

/** Is the new layout wanted: the browser half is bound, or the workspace is and the agent has no legacy desktop computer. An agent that still has one keeps today's Computer tab until the browser half is bound. */
export const usesWorkModel = (d: {
  workspace?: WorkspaceData | undefined;
  browser?: BrowserData | undefined;
  agent?: { computerId?: string | undefined } | undefined;
}): boolean => d.browser !== undefined || (d.workspace !== undefined && (d.agent?.computerId ?? "") === "");

type Watched<V> = { status: "none" } | { status: "loading" } | { status: "ready"; view: V };
/** The live read of an agent's workspace or browser, for every place that shows it. */
export function useWatched<V>(
  src: { watch(agentId: string, on: (v: V) => void): () => void } | undefined,
  agentId: string,
): Watched<V> {
  const [w, setW] = useState<Watched<V>>(src ? { status: "loading" } : { status: "none" });
  useEffect(() => {
    if (!src) {
      setW({ status: "none" });
      return;
    }
    // a new source keeps what was drawn until its first answer: no flicker when the pane data is rebuilt
    setW((was) => (was.status === "ready" ? was : { status: "loading" }));
    return src.watch(agentId, (view) => setW({ status: "ready", view }));
  }, [src, agentId]);
  return w;
}

/** One line where a half is not bound yet. */
export function NotYet({ what, testID }: { what: string; testID: string }): ReactElement {
  return (
    <Text
      testID={testID}
      style={[st.note, { paddingHorizontal: 24 }]}
    >{`${what} is not available on this server yet.`}</Text>
  );
}

/** The browser's one picture in the pane: the live view (off while asleep) in a fixed 8:5 box, and the whole box is one button that opens the browser full screen. */
export function BrowserPicture({
  view,
  name,
  live,
  onOpen,
  onRestart,
  offline = false,
  caption,
}: {
  view: BrowserView;
  name: string;
  live?: ReactElement | undefined;
  onOpen(): void;
  /** the browser stopped: the one action on the greyed picture */ onRestart?: (() => void) | undefined;
  /** the connection to the Space is down: the last picture stays, greyed, and says so */ offline?: boolean;
  caption: string;
}): ReactElement {
  const awake = view.state === "open" || view.state === "takeover";
  return (
    <View style={st.pic}>
      <View style={[st.box]}>
        <View style={st.skeleton}>
          <View style={[st.sk, { width: "44%" }]} />
          <View style={[st.sk, { width: "72%" }]} />
          <View style={[st.sk, { width: "56%" }]} />
        </View>
        {awake && live ? (
          <View testID="browser-live" style={st.liveOver}>
            {live}
          </View>
        ) : (
          <View style={st.playWrap}>
            <View style={st.play}>
              <Icon name="globe" size={18} color="var(--ink-2)" />
            </View>
          </View>
        )}
        {view.state === "error" || offline ? (
          <View style={st.fault2} pointerEvents="box-none">
            <Text testID="browser-fault" style={st.faultText}>
              {offline ? "Reconnecting" : "The browser stopped"}
            </Text>
            {offline ? <Text style={st.note}>The last picture stays.</Text> : null}
            {!offline && onRestart ? (
              <TextButton label="Restart" primary onPress={onRestart} testID="browser-restart-pane" />
            ) : null}
          </View>
        ) : null}
        {/* the press layer sits above everything in the box, so a click always reaches it, whatever the live view draws */}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Open ${name}'s browser`}
          testID="browser-picture"
          onPress={onOpen}
          style={({ hovered }: { hovered?: boolean }) => [st.press, hovered === true && st.pressOver]}
        />
      </View>
      <Text testID="browser-caption" numberOfLines={1} style={st.cap}>
        {caption}
      </Text>
    </View>
  );
}

/** The pane: Terminals, Browser, what it is signed in to. */
export function WorkSections({ deps, window }: { deps: PaneDeps; window?: VirtualWindow }): ReactElement {
  const data = usePaneData();
  const online = useOnline();
  const agentId = data.agent.agentId;
  const name = data.agent.name;
  const clock = data.clock();
  const when = useWhenText();
  const ws = useWatched<WorkspaceView>(data.workspace, agentId);
  const br = useWatched<BrowserView>(data.browser, agentId);
  // where this person may add a computer for the browser (only asked when no computer can run it)
  const browserSetup = useSetup(
    data.browser,
    br.status === "ready" &&
      br.view.state === "error" &&
      barOf(br.view, name, false, 0, null, data.browser?.self === true).action === "setup",
  );
  const [busy, setBusy] = useState(false);
  // the browser opens in the desk (desk-store.ts): a full view that can shrink to a small live picture and stays when this tab is left; this tab only asks for it
  const desk = useDesk();
  const sheet = desk.session?.agentId === agentId && desk.state.mode === "full";
  const [termSheet, setTermSheet] = useState<string | null>(null);
  // no computer can open a terminal here (the same fact the released Terminal tab answered with its one line), and the one line why a press did not open
  const [noComputer, setNoComputer] = useState(false);
  const [openLine, setOpenLine] = useState<string | null>(null);
  const opened = async (e: unknown): Promise<void> => {
    if (data.terminal ? await noComputerFor(data.terminal, e) : false) setNoComputer(true);
    else setOpenLine(reasonOf(e) || "The terminal did not open. Try again.");
  };
  const rt = useOptionalShellRuntime();
  const canManageComputers = allows(rt, GATE.provisionComputer);
  const run = (f: () => Promise<void>): void => {
    setBusy(true);
    void f()
      .catch((e: unknown) => deps.note(reasonOf(e) || "That did not work. Try again."))
      .finally(() => setBusy(false));
  };
  // The agent's terminal is open before anyone asks: when the computer has room and none is open, one is opened here, in the background (nothing waits for it)
  const wsView = ws.status === "ready" ? ws.view : undefined;
  const needsOne =
    wsView !== undefined &&
    wsView.canAttach &&
    (wsView.state === "running" || wsView.state === "asleep") &&
    !wsView.sessions.some((x) => x.owner?.kind === "agent");
  useEffect(() => {
    if (!needsOne) return;
    let live = true;
    void data.workspace
      ?.ensure?.(agentId)
      ?.catch(async (e: unknown) => {
        if (live && data.terminal && (await noComputerFor(data.terminal, e))) setNoComputer(true);
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [needsOne, data.workspace, data.terminal, agentId]);

  const entries: Entry[] = [];
  const wait = sharedWait(wsView, br.status === "ready" ? br.view : undefined);
  if (wait !== null)
    entries.push({
      key: "wait",
      type: "block",
      node: (
        <View style={st.waitBox}>
          <Text testID="work-wait" style={st.waitText}>
            {wait}
          </Text>
        </View>
      ),
    });

  // ---- Terminals
  if (ws.status === "none") {
    entries.push({ key: "l-terminal", type: "block", node: <SectionHead text="Terminals" /> });
    entries.push({
      key: "terminal-none",
      type: "block",
      node: <NotYet what={`${name}'s terminal`} testID="terminal-none" />,
    });
  } else if (ws.status === "loading") {
    entries.push({ key: "l-terminal", type: "block", node: <SectionHead text="Terminals" /> });
    entries.push({
      key: "terminal-loading",
      type: "block",
      node: <View testID="terminal-loading" accessibilityLabel="Loading" style={st.sk2} />,
    });
  } else {
    const v = ws.view;
    const h = terminalsHead(v);
    // no computer can open a terminal and none is open: the head carries no state word (nothing is asleep, there is nothing)
    const nothingHere = noComputer && v.sessions.length === 0 && (v.state === "asleep" || v.state === "running");
    entries.push({
      key: "l-terminal",
      type: "block",
      node: nothingHere ? (
        <SectionHead testID="terminals-head" text="Terminals" />
      ) : (
        <SectionHead testID="terminals-head" text="Terminals" dot={h.dot} word={h.word} />
      ),
    });
    if (!v.canAttach && v.state !== "unavailable") {
      // access none: one line, no list
      entries.push({
        key: "terminal-cannot",
        type: "block",
        node: (
          <View testID="terminal-cannot" style={st.lock}>
            <Icon name="lock" size={16} color="var(--ink-3)" />
            <Text style={st.lockTitle}>{`You cannot see ${name}'s computer`}</Text>
            <Text style={st.note}>{`Only people who can use ${name} can.`}</Text>
          </View>
        ),
      });
    } else if (v.state === "unavailable") {
      entries.push({
        key: "terminal-note",
        type: "block",
        node: (
          <View style={st.fault}>
            <Text testID="terminal-note" style={st.note}>
              {v.line ?? "This Space cannot run a computer yet."}
            </Text>
            {canManageComputers && data.nav.openMachines ? (
              <TextButton
                label="Open Computers"
                primary
                onPress={() => data.nav.openMachines?.()}
                testID="terminal-open-console"
              />
            ) : null}
          </View>
        ),
      });
    } else if (v.state === "error" || v.state === "waiting") {
      if (!(wait !== null && v.state === "waiting"))
        entries.push({
          key: "terminal-note",
          type: "block",
          node: (
            <View style={st.fault}>
              <Text style={st.faultTitle}>
                {v.state === "waiting" ? "Waiting for room" : "This computer could not start"}
              </Text>
              <Text testID="terminal-note" style={st.note}>
                {v.line ??
                  (v.state === "waiting"
                    ? "Other computers are running. Yours starts when one stops."
                    : "The computer did not start.")}
              </Text>
              {v.state === "error" ? (
                <TextButton
                  label="Retry"
                  primary
                  disabled={busy || !online}
                  onPress={() => run(() => data.workspace!.wake(agentId))}
                  testID="terminal-retry"
                />
              ) : null}
            </View>
          ),
        });
    } else {
      const asleep = v.state === "asleep";
      // whose side of the computer this is: a person who only uses the agent has a space of their own on it, and the terminals of others are a count, never a list
      const whose = whoseSide(name, v.ownPlace === true, v.others ?? 0);
      if (whose !== null)
        entries.push({
          key: "terminal-whose",
          type: "block",
          node: (
            <Text testID="terminal-whose" style={[st.note, { paddingHorizontal: 24 }]}>
              {whose}
            </Text>
          ),
        });
      const groups = groupSessions(v.sessions, name, { me: data.me?.id, nameOf: data.nameOf, ownPlace: v.ownPlace });
      for (const g of groups) {
        entries.push({
          key: `g-${g.key}`,
          type: "block",
          node: <GroupHead name={g.name} tag={g.tag} agent={g.kind !== "person"} />,
        });
        for (const sx of g.rows) {
          const w = sessionWords(sx, asleep, { me: data.me?.id, nameOf: data.nameOf });
          const closes = closingWords(
            v.open?.find((o) => o.kind === "terminal" && o.id === sx.terminalId),
            clock.now,
          );
          const line = [sx.lastCommand ? `$ ${sx.lastCommand}` : undefined, closes].filter(Boolean).join(" \u00b7 ");
          entries.push({
            key: `session-${sx.terminalId ?? sx.name}`,
            type: "row",
            title: sessionTitle(sx),
            ...(line ? { note: line } : {}),
            leading: (
              <View style={st.dotLead}>
                <Dot tone={w.dot} />
              </View>
            ),
            // the dot says Running, Idle or Asleep; a word stays only for what a dot cannot say (Ended, who has the keyboard)
            ...(["Idle", "Running", "Asleep"].includes(w.word)
              ? {}
              : { trailing: <Text style={st.state}>{w.word}</Text> }),
            testID: `session-${sx.name}`,
            ...(sx.terminalId !== undefined
              ? {
                  onPress: () =>
                    data.terminal ? setTermSheet(sx.terminalId!) : data.workspace?.open?.(sx.terminalId!),
                }
              : {}),
          });
        }
      }
      // the background jobs the agent keeps running: what each is doing, and a Stop for one that runs
      for (const j of v.jobs ?? []) {
        const w = jobWords(j);
        const live = j.state === "running" || j.state === "restarting" || j.state === "starting";
        entries.push({
          key: `job-${j.jobId}`,
          type: "row",
          title: j.name,
          note: w.note,
          leading: (
            <View style={st.dotLead}>
              <Dot tone={w.dot} />
            </View>
          ),
          trailing:
            live && data.workspace?.stopJob ? (
              <TextButton
                label="Stop"
                testID={`job-stop-${j.jobId}`}
                onPress={() => {
                  setBusy(true);
                  void data.workspace!.stopJob!(agentId, j.jobId)
                    .catch((e: unknown) => setOpenLine(e instanceof Error ? e.message : "The job did not stop."))
                    .finally(() => setBusy(false));
                }}
              />
            ) : (
              <Text style={st.state}>{w.word}</Text>
            ),
          testID: `job-${j.jobId}`,
        });
      }
      // what it is serving: a row for each port something listens on
      for (const p of v.open?.filter((o) => o.kind === "server") ?? [])
        entries.push({
          key: p.id,
          type: "row",
          title: p.name,
          note: "Listening",
          leading: (
            <View style={st.dotLead}>
              <Dot tone="run" />
            </View>
          ),
          testID: p.id,
        });
      // no computer can open one at all: the one plain line, no row that could not open and no picture that pretends to sleep
      if (groups.length === 0 && noComputer)
        entries.push({
          key: "terminal-no-computer",
          type: "block",
          node: (
            <Text testID="terminal-no-computer" style={[st.note, { paddingHorizontal: 24 }]}>
              {NO_COMPUTER_LINE}
            </Text>
          ),
        });
      // nothing open yet (the background open has not landed): the one row it will be, already there and pressable
      else if (groups.length === 0)
        entries.push({
          key: "session-ready",
          type: "row",
          title: "main",
          // an asleep computer says in a quiet line that nothing needs pressing: it wakes when its terminal is opened or the agent runs a command
          ...(asleep ? { note: "Wakes when needed" } : {}),
          leading: (
            <View style={st.dotLead}>
              <Dot tone={asleep ? "zz" : "idle"} />
            </View>
          ),
          trailing: <Text style={st.state}>{asleep ? "Asleep" : "Ready"}</Text>,
          testID: "session-main",
          onPress: () => {
            setOpenLine(null);
            setBusy(true);
            void (async () => {
              try {
                const id = (await data.workspace?.ensure?.(agentId)) ?? undefined;
                if (id !== undefined && data.terminal) setTermSheet(id);
                else await data.workspace!.attach(agentId);
              } catch (e) {
                await opened(e);
              } finally {
                setBusy(false);
              }
            })();
          },
        });
      if (openLine !== null && groups.length === 0 && !noComputer)
        entries.push({
          key: "terminal-open-line",
          type: "block",
          node: (
            <Text testID="terminal-open-line" style={[st.note, { paddingHorizontal: 24 }]}>
              {openLine}
            </Text>
          ),
        });
      for (const p of nothingHere ? [] : (v.projects ?? []))
        entries.push({
          key: `project-${p}`,
          type: "row",
          title: p,
          note: "Shared project folder",
          leading: <LeadIcon name="folder" />,
          testID: `project-${p}`,
        });
    }
  }

  // ---- Browser
  if (br.status === "none") {
    entries.push({ key: "l-browser", type: "block", node: <SectionHead text="Browser" /> });
    entries.push({
      key: "browser-none",
      type: "block",
      node: <NotYet what={`${name}'s browser`} testID="browser-none" />,
    });
  } else if (br.status === "loading") {
    entries.push({ key: "l-browser", type: "block", node: <SectionHead text="Browser" /> });
    entries.push({
      key: "browser-loading",
      type: "block",
      node: (
        <View
          testID="browser-loading"
          accessibilityLabel="Loading"
          style={[st.sk2, { aspectRatio: 1.6, height: undefined }]}
        />
      ),
    });
  } else {
    const v = br.view;
    const h = browserHead(v);
    // nothing can run a computer here: no head and no picture of a browser asleep that would open on nothing
    const hideBrowser = noComputer && v.state === "closed" && (wsView?.sessions.length ?? 0) === 0;
    if (!hideBrowser)
      entries.push({
        key: "l-browser",
        type: "block",
        node: <SectionHead testID="browser-head" text="Browser" dot={h.dot} word={h.word} />,
      });
    if (hideBrowser) {
      // (nothing drawn)
    } else if (v.state === "error" && barOf(v, name, false, 0, null, data.browser?.self === true).action === "setup") {
      // no computer here can run the browser: the same state the desk shows (a quiet icon, the title, the reason, one button), so a person never meets two looks for one problem
      const why = barOf(v, name, false, 0, null, data.browser?.self === true);
      entries.push({
        key: "browser-cannot",
        type: "block",
        node: (
          <View testID="browser-note" style={{ height: 200 }}>
            <BrowserNotStarted
              title={why.title}
              note={why.note}
              busy={false}
              needsSetup
              setup={browserSetup}
              onRetry={() => run(() => data.browser!.open(agentId))}
            />
          </View>
        ),
      });
    } else if (!v.canTakeOver) {
      // a browser that cannot run says so in one line; a person who may not open it is told why
      const said = v.state === "error" || v.state === "waiting" ? v.line : undefined;
      entries.push({
        key: "browser-cannot",
        type: "block",
        node: (
          <Text
            testID={said !== undefined ? "browser-note" : "browser-cannot"}
            style={[st.note, { paddingHorizontal: 24 }]}
          >
            {said ?? v.cannotTakeOver ?? `You cannot open ${name}'s browser.`}
          </Text>
        ),
      });
    } else {
      const caption =
        v.state === "closed"
          ? v.lastActiveAt !== undefined
            ? `Last seen ${when(v.lastActiveAt, clock.now)}`
            : `Opens when ${name} loads a page.`
          : v.state === "takeover"
            ? v.mine === true
              ? "You have the browser"
              : `${v.takenBy ?? "Someone"} is using the browser`
            : v.state === "waiting"
              ? "Waiting for room"
              : v.state === "error"
                ? "The browser stopped"
                : (v.caption ?? "");
      entries.push({
        key: "browser-picture",
        type: "block",
        node: (
          <BrowserPicture
            view={v}
            name={name}
            caption={caption}
            onOpen={() => {
              if (data.browser)
                deskOpen({
                  agentId,
                  name,
                  data: data.browser,
                  call: data.call,
                  note: deps.note,
                  threadId: data.threadId,
                  pane: data,
                  deps,
                });
            }}
            offline={!online}
            onRestart={() => run(() => data.browser!.open(agentId))}
            live={
              <PreviewImage
                call={data.call}
                agentId={agentId}
                active={!sheet && (v.state === "open" || (v.state === "takeover" && v.mine === true))}
              />
            }
          />
        ),
      });
      // the logins its profile keeps; the section is there only when there are some
      if (v.sites.length > 0)
        entries.push({ key: "l-sites", type: "block", node: <SectionHead text="Signed in on its computer" /> });
      for (const x of v.sites) {
        const out = (): void => run(() => data.browser!.signOut(agentId, x.site));
        const menu: MenuEntry[] = [{ label: "Sign out", danger: true, onSelect: out }];
        entries.push({
          key: `site-${x.site}`,
          type: "row",
          title: x.site,
          note: `${x.signedInAs ? `${x.signedInAs} \u00b7 ` : ""}${dayMonth(x.since, clock)}`,
          leading: <LeadIcon name="lock" />,
          testID: `site-${x.site}`,
          menu,
        });
      }
    }
  }
  // An agent that still has an older desktop: there is no desktop to open any more (one Computer tab, owner ruling 6 Nov 2026; the drawing of 13 Nov has none), so the row never says "Open". It is only
  // the way to remove the old one, for the people who can, and it opens the Console at that computer. Nobody else is shown a row that could do nothing for them.
  const older = data.agent.computerId ?? "";
  const removeOlder = olderDesktopMenu({
    canRemove: canManageComputers,
    open: data.nav.openComputerInConsole ? () => data.nav.openComputerInConsole?.(older) : undefined,
  });
  // the tabs it opened itself, in its own browser or in a person's Chrome
  for (const t of wsView?.open?.filter((o) => o.kind === "tab") ?? [])
    entries.push({
      key: `tab-${t.id}`,
      type: "row",
      title: t.name,
      note: [t.where === "own" ? "In your Chrome" : undefined, closingWords(t, clock.now)]
        .filter(Boolean)
        .join(" \u00b7 "),
      leading: <LeadIcon name="globe" />,
      testID: `tab-${t.id}`,
    });
  if (older !== "" && removeOlder.length > 0) {
    entries.push({ key: "l-older", type: "block", node: <SectionHead text="Older desktop" /> });
    entries.push({
      key: "older-desktop",
      type: "row",
      title: "Remove its older desktop",
      note: "In Console > Computers",
      leading: <LeadIcon name="trash" />,
      testID: "older-desktop",
      onPress: removeOlder[0]!.onSelect,
    });
  }
  return (
    <View style={st.fill}>
      <PaneList entries={entries} {...(window ? { window } : {})} testID="work-list" />
      {termSheet !== null && data.terminal ? (
        <TerminalSheet
          data={data.terminal}
          agentName={name}
          asleep={wsView?.state === "asleep"}
          watchOnly={wsView === undefined || wsView.takeOver === false}
          sessions={wsView?.sessions ?? []}
          start={termSheet}
          me={data.me?.id}
          nameOf={data.nameOf}
          onDrawn={() => data.workspace?.refresh?.(agentId)}
          onClose={() => setTermSheet(null)}
        />
      ) : null}
    </View>
  );
}

const st = StyleSheet.create({
  fill: { flex: 1, minHeight: 0 },
  waitBox: { marginHorizontal: 24, marginTop: 10, marginBottom: 2, gap: 8 },
  waitText: { fontSize: 13, lineHeight: 18, color: "var(--ink)" as string },
  note: { fontSize: 12.5, lineHeight: 18, color: "var(--ink-3)" as string },
  state: { fontSize: 12, color: "var(--ink-3)" as string },
  dotLead: { width: 18, marginRight: 4, alignItems: "center", justifyContent: "center" },
  sk2: { height: 60, marginHorizontal: 24, borderRadius: 10, backgroundColor: "var(--sunk)" as string },
  lock: { marginHorizontal: 24, marginTop: 8, gap: 6, alignItems: "flex-start" },
  lockTitle: { fontSize: 13, fontWeight: "500", color: "var(--ink)" as string },
  fault: { marginHorizontal: 24, marginTop: 4, gap: 8, alignItems: "flex-start" },
  faultTitle: { fontSize: 13, fontWeight: "500", color: "var(--ink)" as string },
  pic: { marginHorizontal: 24, gap: 8 },
  box: {
    width: "100%" as unknown as number,
    maxWidth: 520,
    aspectRatio: 1.6,
    borderRadius: 12,
    overflow: "hidden",
    backgroundColor: "#f5f6f8" as string,
    borderWidth: 1,
    borderColor: "var(--line-2)" as string,
  },
  press: {
    position: "absolute",
    left: 0,
    top: 0,
    right: 0,
    bottom: 0,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "transparent",
  } as object,
  pressOver: { borderColor: "var(--accent)" as string },
  fault2: {
    position: "absolute",
    left: 0,
    top: 0,
    right: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    backgroundColor: "rgba(245,246,248,0.78)" as string,
    zIndex: 3,
  },
  faultText: { fontSize: 13, fontWeight: "500", color: "#1f2430" as string },
  skeleton: { position: "absolute", left: 0, top: 0, right: 0, bottom: 0, padding: 18, gap: 10 },
  sk: { height: 8, borderRadius: 4, backgroundColor: "#e3e5ea" as string },
  liveOver: { position: "absolute", left: 0, top: 0, right: 0, bottom: 0 },
  playWrap: {
    position: "absolute",
    left: 0,
    top: 0,
    right: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  play: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "var(--raised)" as string,
  },
  cap: { fontSize: 12, color: "var(--ink-3)" as string },
});
