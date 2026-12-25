// The Chats place with every screen mounted (P-L9b_23, spec 3.2, 2.5, 2.6, 2.7). The sidebar is on the left; the middle shows what `Shown` says (a chat, the Needs you page, an agent's
// page, a helper's chat); the right shows the agent's pane or a terminal; layers (the computer popup, the recording sheet, Connect an outside agent, All agents, the terminal list and
// rules) sit over it. Every door is one `Go` function over the pure `step`: a face's "Open Intake's Page", the helper icon, the channel menu's "Connect an Outside Agent", the Computer
// chip, a face in the sidebar, a request in Needs you all end in the same place. The data comes from the runtime the shell built for the open Space (live queries over the kept copy
// and `call`), never from sample data. A link from another place arrives as `hash` and becomes the first thing shown.
import { SIDEBAR } from "../../../../../../ui/src/SidePane/layout.ts";
import { shellTarget, useViewer } from "../../../shell/reach/viewer.ts";
import { useComputersAvailable } from "../../../shell/computers-available.ts";
import { ImportedSession } from "../imported/ImportedSession.tsx";
import type { ImportedData } from "../imported/ImportedSession.tsx";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ReactElement } from "react";
import { StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { SidePane } from "../../../../../../ui/src/SidePane/index.tsx";
import type { VirtualWindow } from "../../../../../../ui/src/VirtualList/index.tsx";
import type { CapMap } from "../../../../../../generated/types.ts";
import type { Principal } from "../../../shell/session/runtime-data.ts";
import { conversationData } from "../../../shell/providers/chats-data.ts";
import type { ChatsActions } from "../../../shell/providers/chats-data.ts";
import { GATE, allows } from "../../../shell/providers/runtime.tsx";
import type { ShellRuntime } from "../../../shell/providers/runtime.tsx";
import { AgentPage, AgentPageLoading } from "../agentpage/AgentPage.tsx";
import { ComputerPopup, ComputerPopupLoading } from "../computer/ComputerPopup.tsx";
import { NO_CAPTURE } from "../computer/model.ts";
import { Conversation, ConversationLoading } from "../conversation/Conversation.tsx";
import { moveDraft } from "../conversation/EarlyComposer.tsx";
import { createComposerFill } from "../conversation/data.tsx";
import type { ComposerFill, ConversationNav } from "../conversation/data.tsx";
import { HelperChat, HelperChatLoading } from "../helper/HelperChat.tsx";
import { AgentPane } from "../AgentPane.tsx";
import { useShown } from "../crew/run/useShown.ts";
import { DeskHost } from "../rightpane/Desk.tsx";
import { CrewProvider } from "../crew/context.tsx";
import { SessionProvider } from "../session/context.tsx";
import { useAddSheet } from "../addsheet/index.ts";
import { pokeInput } from "../../../../../../ui/src/AccessSheet/index.tsx";
import { usePhone } from "../../inbox/softphone/phone.tsx";
import { ChatsSidebar, ChatsSidebarSlot } from "../sidebar/ChatsSidebar.tsx";
import { ConnectOutsideAgent } from "./ConnectOutsideAgent.tsx";
import type { ConnectProps } from "./ConnectOutsideAgent.tsx";
import { SearchPage } from "../search/SearchPage.tsx";
import type { SearchData } from "../search/SearchPage.tsx";
import {
  channelThread,
  isChannelId,
  copy,
  threadDoor,
  agentPageData,
  askWith,
  chatOpening,
  chatWith,
  createCapture,
  createGo,
  helperData,
  needsData,
  newKey,
  popupData,
  terminalData,
  wireConversation,
  wirePane,
  wireSidebar,
} from "./data.ts";
import type { CaptureCounter, Go, LineAction } from "./data.ts";
import { useLive } from "./live.ts";
import { noteThreadKind } from "../../../shell/ask/screen.ts";
import {
  START,
  fromHash,
  linkedTo,
  openKeyOf,
  isOwnEcho,
  personOfHash,
  routeKeyOf,
  step,
  takesAddress,
  workOf,
} from "./route.ts";
import { PendingChat } from "../landing/PendingChat.tsx";
import { firstWords, holdPending } from "../landing/pending.ts";
import { Landing } from "../landing/Landing.tsx";
import { ThreadSide } from "./ThreadSide.tsx";
import { NotesArtifactsFrame } from "./NotesArtifactsFrame.tsx";
import { rememberNotesTab } from "../notes/notes-tab.ts";
import type { NotesInitial } from "../notes/NotesPage.tsx";
import { setAgentFaces } from "../../../../../../ui/src/Avatar/assistant.ts";
import { useDirectory } from "../../../shell/providers/automations-directory.ts";
import { usePaneMemory } from "./pane-memory.ts";
import { nextTrail, thingOf } from "./thing-model.ts";
import type { Thing } from "./thing-model.ts";
import { openIn, takeOpenHow } from "../../../shell/tabs/open-how.ts";
import { ProfilePane, afterClose, profileTab, withTab } from "../rightpane/ProfilePane.tsx";
import type { ProfileTab } from "../rightpane/ProfilePane.tsx";
import type { PaneKind, TabKey } from "../rightpane/model.ts";
import { ChatDetails } from "../rightpane/ChatDetails.tsx";
import { paneAction, paneSubject } from "../rightpane/subject.ts";
import { readReplyDetails } from "../details/read.ts";
import type { Call } from "../details/read.ts";
import { Avatar, avatarOf } from "../../../../../../ui/src/Avatar/index.tsx";
import { WORKSPACE_MIN_W, Workspace } from "./Workspace.tsx";
import { ChatWork } from "../tasks/ChatWork.tsx";
import {
  AgentForm,
  AgentInTrash,
  AgentShareHost,
  AllAgents,
  ArtifactView,
  ArtifactsPage,
  CrewSide,
  GoalPage,
  NotesPage,
  PhoneProfile,
  ProjectChatGate,
  ProjectScreen,
  ReplyDetailsPane,
  TaskDetail,
  TasksPage,
  TerminalList,
  TerminalRules,
  TerminalTab,
  ThingPane,
  preloadChatsPages,
} from "./lazy-pages.tsx";
import { openSkills } from "../install/open.ts";
import type { Act, Route, Shown } from "./route.ts";
import { nameOr } from "../names.ts";
import { ACTION_NOTICE_MS, PASSING_MS } from "../../../shell/noticeslot/model.ts";
import { useLineNotice } from "../../../shell/noticeslot/use-notice.ts";
import { viewing } from "../../../shell/noticeslot/viewing.ts";
import { LoadFailed, onBackToStart } from "../../../../../../ui/src/States/Loads.tsx";
import type { LoadFailure } from "../../../../../../ui/src/States/Loads.tsx";
import { GoalsPage } from "../goals/GoalsPage.tsx";
import { NO_AGENT_ID, NO_AGENT_LINE } from "../../../../../../lib/agent-kind.ts";

/** A channel id; the place shows a channel as its main thread. */

type ThreadOut = CapMap["threads.get"]["out"];
type RecentOut = CapMap["chat.recent"]["out"];
type AgentOut = CapMap["agents.get"]["out"];
type ComputersOut = CapMap["computers.list"]["out"];
type ComputerOut = CapMap["computers.get"]["out"];
type RecordingOut = CapMap["computers.recording.get"]["out"];

export const SIDEBAR_W = SIDEBAR.def;
export const PANE_W = 340;
export const TERMINAL_W = 480;
/** Under this width the agent's pane and the terminal fill the window (the sidebar is the shell's slot, which has its own phone view). */
export const WIDE = 640;
const LINE_MS = 4000;
/** The terminal glyph of the tab (the same drawing ui/Terminal uses). */
const TERMINAL_ICON =
  '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="12" height="10" rx="2"/><path d="M5 6.5l2 1.8-2 1.8M8.8 10.2H11"/></svg>';

const NO_PEOPLE: Principal[] = [];

export interface ChatsMountedProps {
  rt: ShellRuntime;
  /** The link another place opened this one with: `screen=chats.agent-page&agentId=...`. */
  hash?: string;
  /** The hub's count of addresses that came from outside (HubState.links): a link back to the page just left still reaches the page. */
  links?: number;
  /** The hub's count of addresses a place wrote itself (HubState.reports). */
  reports?: number;
  /** The address of the place's last own report, as of now (HubState.ownHash). */
  ownHash?: () => string;
  /** What to show first, instead of the link (tests and screenshots). */
  initial?: Shown;
  /** Pins which rows are drawn (tests and screenshots draw them all). */
  window?: VirtualWindow;
  /** What is open, as a hash, for the tab strip and the address: a chat is a tab of its own. */
  opened?: (target: {
    subject?: { type: string; id: string };
    screen?: string;
    args?: Record<string, unknown>;
  }) => void;
  /** The middle is about to change: the shell keeps a still copy on screen until the next view is ready. */
  onSwitch?: () => void;
  /** Names the selected tab for the chat that is starting, before the chat has an id. */
  onTitle?: (title: string) => void;
  /** Closes the tab this page sits in: a page that is finished leaves no stale tab behind. */
  closeSelf?: () => void;
  /** A phone: what opens from the first screen goes on top of its history, so Back returns here. */
  stacked?: boolean;
  /** Opens a link of this place in a tab behind this one (a row's "Open in New Tab"). Left out where the shell has no tabs. */
  openInNewTab?: (hash: string) => void;
  /** Where Notes starts: a sheet, a menu or the bar open (tests and screenshots). */
  notesInitial?: NotesInitial;
  /** The chat's doors (open Skills, open Hooks, ...) as the conversation gets them: tests press them the way a card or a hook line does. */
  onNav?: (nav: ConversationNav) => void;
}

export function ChatsMounted({
  rt,
  hash = "",
  links = 0,
  reports = 0,
  ownHash,
  initial,
  window,
  opened,
  onSwitch,
  onTitle,
  closeSelf,
  stacked = false,
  openInNewTab,
  notesInitial,
  onNav,
}: ChatsMountedProps): ReactElement {
  const [shown, setShown] = useState<Shown>(() => initial ?? (hash === "" ? START : fromHash(hash)));
  const [line, setLineState] = useState<{ text: string; action?: LineAction } | null>(null);
  const setLine = useCallback(
    (text: string, action?: LineAction): void => setLineState(action ? { text, action } : { text }),
    [],
  );
  const [counter] = useState<CaptureCounter>(createCapture);
  // what a pane or the agent's page asks the composer to hold (Ask about this file, Change by Asking)
  const [fill] = useState<ComposerFill>(createComposerFill);

  const live = useSyncExternalStore(rt.principals.subscribe, rt.principals.getSnapshot, rt.principals.getSnapshot);
  const list = live.status === "ready" ? live.data : NO_PEOPLE;
  const byId = useMemo(() => new Map(list.map((p) => [p.id, p] as const)), [list]);
  const pickList = useMemo(
    () =>
      list
        .filter((p) => p.kind === "person" || p.kind === "agent")
        .map((p) => ({ id: p.id, name: p.name, kind: p.kind === "agent" ? ("agent" as const) : ("person" as const) })),
    [list],
  );
  const nameOf = useCallback(
    (id: string): string => (id === rt.assistant.id ? rt.assistant.name : nameOr(byId.get(id)?.name, id)),
    [byId, rt.assistant.id, rt.assistant.name],
  );

  // the parts a person opens on request (a task, the terminal, the artifacts) are fetched once the first screen is drawn and the page is idle, so a press on them finds their code here
  useEffect(() => {
    const w = globalThis as {
      requestIdleCallback?: (f: () => void, o?: { timeout: number }) => number;
      cancelIdleCallback?: (n: number) => void;
    };
    const go = (): void => void preloadChatsPages().catch(() => undefined);
    if (w.requestIdleCallback) {
      const id = w.requestIdleCallback(go, { timeout: 2500 });
      return () => w.cancelIdleCallback?.(id);
    }
    const t = setTimeout(go, 1500);
    return () => clearTimeout(t);
  }, []);

  // what someone picked on an agent's page shows on every face of that agent
  useEffect(() => {
    let live = true;
    void Promise.resolve(rt.call("agents.list", { section: "space" })).then(
      (o) => {
        if (live)
          setAgentFaces((o as CapMap["agents.list"]["out"]).agents.map((a) => ({ id: a.agentId, face: a.face })));
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [rt, shown.route.view]);

  useEffect(() => {
    if (line === null) return undefined;
    const t = setTimeout(() => setLineState(null), LINE_MS);
    return () => clearTimeout(t);
  }, [line]);
  // the line (Copied the name, Could not open the Ask, with its one action) shows in the title bar (shell/noticeslot), not as a pill over the chat
  useLineNotice(
    line,
    line?.action
      ? {
          label: line.action.label,
          run: () => {
            const run = line.action?.run;
            setLineState(null);
            run?.();
          },
        }
      : undefined,
    line?.action ? ACTION_NOTICE_MS : PASSING_MS,
  );

  const routeNow = useRef(shown.route.view);
  routeNow.current = shown.route.view;
  const act = useCallback(
    (a: Act): void => {
      routeFrom.current = null;
      if (stacked && a.t === "chat" && routeNow.current === "new" && a.threadId !== "") {
        opened?.({ subject: { type: "thread", id: a.threadId } });
        return;
      }
      if (
        a.t === "chat" ||
        a.t === "new" ||
        a.t === "tasks" ||
        a.t === "goals" ||
        a.t === "task" ||
        a.t === "artifacts" ||
        a.t === "artifact" ||
        (a.t === "notes" && routeNow.current !== "notes") ||
        a.t === "agent-form" ||
        a.t === "agent" ||
        a.t === "needs"
      )
        onSwitch?.();
      setShown((s) => step(s, a));
    },
    [onSwitch, stacked, opened],
  );
  // a link from another place, a notification or the Space menu while Chats is already open
  // an agent form that came in on a link of its own (a tab opened for it) closes that tab when it is done; one opened in this tab from the sidebar's New agent leaves the tab and goes on to the chat in it
  const formTab = useRef(hash !== "" && fromHash(hash).route.view === "agent-form");
  const linked = useRef(hash);
  // The address the page on screen came from when it followed the tab (a Back, a tab switch, a link), null when the person's own press made it. A page that followed an address the tab has
  // since left is out of date: it must not write itself back into the tab (two quick Backs made the page and the tab undo each other until React gave up, #185).
  const routeFrom = useRef<string | null>(null);
  const hashNow = useRef(hash);
  hashNow.current = hash;
  const linksSeen = useRef(links);
  const reportsSeen = useRef(reports);
  const hashSeen = useRef(hash);
  useEffect(() => {
    // An address that came from outside (a link, a pasted address, a goto) while the page was drawn for the same address twice (it left the address and was sent back to it before the gap was drawn:
    // Move to Trash on an agent's page, then a link to that agent's page) still takes the page: the hub counts the links, and the page's own reports are never among them, so a click inside
    // the page is never overwritten (agent-delete.keyboard, kinds-b.panes, 24 Nov 2026). takesAddress, route.ts.
    const linksSince = links - linksSeen.current;
    linksSeen.current = links;
    const hashChanged = hash !== hashSeen.current;
    hashSeen.current = hash;
    const reportsSince = reports - reportsSeen.current;
    reportsSeen.current = reports;
    // the page's own report coming back is not a link: the page already shows what it reported
    if (isOwnEcho({ hashChanged, reportsSince, linksSince, hash, ownHash: ownHash?.() ?? "\u0000" })) {
      linked.current = hash;
      return;
    }
    const at = fromHash(hash);
    if (
      !takesAddress({
        hashChanged,
        alreadyTook: hash === linked.current,
        linksSince,
        layerOrTerminal: at.layer !== null || at.terminalId !== null,
      })
    )
      return;
    linked.current = hash;
    // a person's profile opens beside what is on screen (the right pane), so the page itself stays
    if (personOfHash(hash) !== null) return;
    // a tab switch or a link: the same thing already on screen keeps its pane and its place
    routeFrom.current = hash;
    setShown((s) => linkedTo(s, hash));
    forgetLayerLink(hash);
  }, [hash, links, reports]);
  // A popover or sheet a link opened (the terminal list, All agents, the rules) is not a place: if it stayed in the tab's address, closing it and coming back, or a reload, opened it again, and the landing address
  // /chat could not clear it (the tab shows what the tab holds). The tab goes back to what is really open as soon as the layer has been taken.
  const forgetLayerLink = (h: string): void => {
    if (h === "" || fromHash(h).layer === null) return;
    linked.current = "";
    setAddressTick((n) => n + 1);
  };
  const [addressTick, setAddressTick] = useState(0);
  useEffect(() => {
    forgetLayerLink(hash);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // what is open follows into the tab and the address (the Chats tab moves with it; tabs/store.ts moveTab), so coming back lands on it
  const openedRef = useRef(opened);
  openedRef.current = opened;
  const routeKey = routeKeyOf(shown.route);
  useEffect(() => {
    const report = openedRef.current;
    if (!report || routeKey === "") return;
    // this page followed an address the tab has left: the tab is the newer word, and the page is about to follow it
    if (routeFrom.current !== null && routeFrom.current !== hashNow.current) return;
    // a link was taken in this very commit (the page is about to show what it names, and its state is only updated after this effect): the page this effect was made for is the one being left, and
    // its report would write the old address over the link or the tab switch (the landing page reported "" over a tab it had just switched to; tabs.switch-a)
    if (routeFrom.current !== null) {
      const taken = fromHash(routeFrom.current);
      if (taken.layer === null && taken.terminalId === null && routeKeyOf(taken.route) !== routeKey) return;
    }
    if (routeKey === "new") report({});
    else if (routeKey === "tasks") report({ screen: "tasks.my-work" });
    else if (routeKey === "goals") report({});
    else if (routeKey === "artifacts") report({ screen: "chats.artifacts" });
    else if (routeKey === "notes") report({ screen: "chats.notes" });
    else if (routeKey.startsWith("x:")) report({ subject: { type: "artifact", id: routeKey.slice(2) } });
    else if (routeKey.startsWith("j:")) {
      const [id, tab] = routeKey.slice(2).split(":");
      report({ subject: { type: "project", id: id! }, ...(tab ? { args: { tab } } : {}) });
    } else if (routeKey.startsWith("g:") && routeKey !== "g:")
      report({ screen: "chats.agent-page", args: { agentId: routeKey.slice(2) } });
    else if (routeKey.startsWith("a:"))
      report({ screen: "chats.agent-form", ...(routeKey.length > 2 ? { args: { agentId: routeKey.slice(2) } } : {}) });
    else if (routeKey.startsWith("t:") && routeKey !== "t:")
      report({ subject: { type: "thread", id: routeKey.slice(2) } });
    else if (routeKey.startsWith("k:")) report({ subject: { type: "task", id: routeKey.slice(2) } });
  }, [routeKey, addressTick]);
  // An Ask link names an agent and an object; the thread it opens is found or made, then shown as a chat.
  const asking = shown.route.view === "ask" ? shown.route : null;
  useEffect(() => {
    if (asking === null) return undefined;
    let live = true;
    const who = asking.agentId === "assistant" ? rt.assistant.id : asking.agentId;
    // no agent of their own yet: nothing to ask, and the screen says so
    if (who === NO_AGENT_ID) {
      setLine(NO_AGENT_LINE);
      return undefined;
    }
    const found =
      asking.scopeType === ""
        ? asking.first
          ? chatOpening(rt, who, asking.first, asking.heading)
          : chatWith(rt, who)
        : askWith(rt, who, asking.scopeType, asking.scopeId, asking.bringFrom, asking.first);
    void found.then((id) => {
      if (!live) return;
      if (id) {
        if (asking.draft) fill.set(asking.draft);
        if (asking.first)
          holdPending(id, {
            title: asking.heading ?? firstWords(asking.first),
            text: asking.first,
            files: [],
            lead: asking.agentId === "assistant" ? rt.assistant.name : nameOf(asking.agentId),
          });
        act({ t: "chat", threadId: id, pane: true });
      } else {
        setLine("Could not open the Ask. You may not see that yet.");
        act({ t: "agent", agentId: who, tab: "chats" });
      }
    });
    return () => {
      live = false;
    };
  }, [
    asking?.agentId,
    asking?.scopeType,
    asking?.scopeId,
    asking?.bringFrom,
    asking?.draft,
    asking?.first,
    asking?.heading,
    rt,
    act,
    fill,
  ]);
  const titleTab = useRef(onTitle);
  titleTab.current = onTitle;
  // before the first paint of the opening message, so the tab is named in the same frame
  useLayoutEffect(() => {
    if (asking?.first) titleTab.current?.(asking.heading ?? firstWords(asking.first));
  }, [asking?.first, asking?.heading]);
  const go = useMemo<Go>(() => createGo(rt, act, nameOf, setLine), [rt, act, nameOf]);
  // right tabs: what was opened from a chat, closable, after the pane's own. Pressing any face or name opens that profile here, person or agent.
  const [rightTabs, setRightTabs] = useState<readonly ProfileTab[]>([]);
  const [rightOn, setRightOn] = useState<string | null>(null);
  // the tab the pane picked by itself (not one the person pressed), and the chat whose first choice is made
  const autoTab = useRef<string | null>(null);
  const selectedFor = useRef<string | null>(null);
  // a hook line in the chat opens the pane on Hooks, at that hook
  const [paneTab, setPaneTab] = useState<TabKey | undefined>(undefined);
  // "Back to Chats" on a refusal (ui/States) shows the start, where the list is
  const placeRef = useRef<{ getBoundingClientRect?: () => { width: number; height: number } } | null>(null);
  // a copy kept mounted behind another place reads nothing of the runtime until it shows again
  const placeShown = useShown(placeRef);
  // only the Chats place that is on screen hears it: a copy kept mounted behind another place has no size
  useEffect(
    () =>
      onBackToStart(() => {
        const b = placeRef.current?.getBoundingClientRect?.();
        if (b !== undefined && (b.width === 0 || b.height === 0)) return;
        act({ t: "new" });
      }),
    [act],
  );
  const [hookSel, setHookSel] = useState<string | null>(null);
  // each chat opens on what it is: a tab asked for in one chat (Hooks, Knows, Skills) is not carried to the next
  // the task open beside the chat it was pressed in; it closes when the chat changes
  const [sideTask, setSideTask] = useState<string | null>(null);
  // a file or a record named in the chat opens beside it too (D3): one thing at a time, the ones it replaced kept for Back in the pane
  const [thingTrail, setThingTrail] = useState<readonly Thing[]>([]);
  const openSideTask = useCallback((id: string): void => {
    setThingTrail([]);
    setSideTask(id);
  }, []);
  const chatShown = shown.route.view === "chat" ? shown.route.threadId : null;
  useEffect(() => {
    setSideTask(null);
    setThingTrail([]);
  }, [chatShown]);
  // each chat keeps its pane, closed as well as open, and on which tab, for as long as the app is open, so leaving the tab and coming back (or Back) finds the pane as it was (NAV-2026-11-14 rules 1 and 5)
  usePaneMemory({
    chat: chatShown,
    pane: shown.pane,
    tab: paneTab,
    arrive: (mem) => {
      setPaneTab(mem?.tab);
      setHookSel(null);
    },
    setPane: (open) => act({ t: open ? "pane-open" : "pane-close" }),
  });
  const profile = useCallback(
    (id: string, asPerson = false): void => {
      const agent =
        id === rt.assistant.id
          ? ("assistant" as const)
          : asPerson || byId.get(id)?.kind === "person"
            ? ("person" as const)
            : ("agent" as const);
      const tab = profileTab(id, nameOf(id), agent);
      setRightTabs((t) => withTab(t, tab));
      setRightOn(tab.key);
    },
    [rt.assistant.id, byId, nameOf],
  );
  // a link to a person (a face in a project's People, a mention): their profile opens in the right pane, here
  const personLinked = useRef<string | null>(null);
  useEffect(() => {
    const id = personOfHash(hash);
    if (id === null || personLinked.current === hash) return;
    personLinked.current = hash;
    profile(id, true);
  }, [hash, profile]);
  // a reply's Details: one tab, which shows the reply asked for last (opening another reply's Details moves the tab to it)
  const replyDetails = useCallback(
    (threadId: string, messageId: string, agentId?: string): void => {
      const tab: ProfileTab = {
        key: "details",
        id: messageId,
        title: "Details",
        kind: "details",
        threadId,
        ...(agentId ? { agentId } : {}),
      };
      setRightTabs((t) =>
        t.some((x) => x.key === "details") ? t.map((x) => (x.key === "details" ? tab : x)) : [...t, tab],
      );
      setRightOn("details");
      // the details sit in the agent pane's tabs: a task open beside the chat steps aside so they show
      setSideTask(null);
      go.openPane();
    },
    [go],
  );
  const closeRight = useCallback(
    (key: string): void => {
      setRightOn((on) => {
        if (on !== key) return on;
        return afterClose(rightTabs, key);
      });
      setRightTabs((t) => t.filter((x) => x.key !== key));
    },
    [rightTabs],
  );
  // a project on its Chat tab runs the project's channel through the same conversation machinery as any chat (composer, crew strip, side pane, thread replies): the route is the channel's chat
  // while the project page frames it
  const projectView = shown.route.view === "project" ? shown.route : null;
  const projectChat = projectView !== null && (projectView.tab === null || projectView.tab === "chat");
  const [pjChannel, setPjChannel] = useState<{
    projectId: string;
    channelId: string;
    title?: string;
    why?: string;
    notIn?: boolean;
  } | null>(null);
  const [pjTick, setPjTick] = useState(0);
  useEffect(() => {
    if (!projectView) return undefined;
    let live = true;
    // the project's channel is shown as its main thread (the thread capabilities refuse a channel id); it is resolved here, so the route stays the project's and the page frames the chat
    let title: string | undefined;
    const set = (channelId: string, why?: string, notIn?: boolean): void => {
      if (live)
        setPjChannel({
          projectId: projectView.projectId,
          channelId,
          ...(title ? { title } : {}),
          ...(why ? { why } : {}),
          ...(notIn ? { notIn } : {}),
        });
    };
    void Promise.resolve(rt.call("projects.get", { projectId: projectView.projectId })).then(
      (o) => {
        const pj = (o as { project: { channelId: string; title?: string } }).project;
        const channelId = pj.channelId;
        title = pj.title;
        void channelThread(rt.call as (cap: string, input: unknown) => Promise<unknown>, channelId).then(
          async (r) => {
            if (!("threadId" in r)) {
              // a closed chat answers "not found" to somebody outside it, an admin too: the project is open to them, so its chat is a place they are not in
              const code = "failure" in r ? r.failure.code : undefined;
              const outside = code === "permission.not_found" || code === "validation.not_found";
              set("", code !== undefined && !outside ? r.failure.message : undefined, outside);
              return;
            }
            // the chat is invite-only: someone who may see the project but is not in its chat (a Space admin) cannot read the thread, which is not an error but a place they are not in yet
            try {
              await rt.call("threads.get", { threadId: r.threadId });
              moveDraft(`pj:${projectView.projectId}`, r.threadId, rt.me.id);
              set(r.threadId);
            } catch {
              set("", undefined, true);
            }
          },
          () => set("", "The project chat could not be read."),
        );
      },
      () => set(""),
    );
    return () => {
      live = false;
    };
  }, [rt, projectView?.projectId, pjTick]); // eslint-disable-line react-hooks/exhaustive-deps -- one read per project, and again after the person joins
  const pjReady = projectChat && projectView !== null && pjChannel?.projectId === projectView.projectId;
  // no main channel (yet): the empty chat with the composer ready, never a list of old chats
  const route: Route = pjReady
    ? pjChannel!.channelId === ""
      ? { view: "new" }
      : { view: "chat", threadId: pjChannel!.channelId }
    : shown.route;
  const width = useWindowDimensions().width;
  const narrow = width > 0 && width < WIDE;
  // the sidebar draws the row of what the middle shows, however it was opened (a row, a tab, a link, Cmd-K)
  const openKey = openKeyOf(route);
  // Cmd/Ctrl+Shift+F searches every chat, from anywhere in the place
  useEffect(() => {
    const g = globalThis as unknown as {
      addEventListener?: (
        t: string,
        f: (e: {
          key: string;
          metaKey?: boolean;
          ctrlKey?: boolean;
          shiftKey?: boolean;
          preventDefault: () => void;
        }) => void,
      ) => void;
      removeEventListener?: (t: string, f: unknown) => void;
    };
    const onKey = (e: {
      key: string;
      metaKey?: boolean;
      ctrlKey?: boolean;
      shiftKey?: boolean;
      preventDefault: () => void;
    }): void => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "f") {
        e.preventDefault();
        go.search();
      }
    };
    g.addEventListener?.("keydown", onKey);
    return () => g.removeEventListener?.("keydown", onKey);
  }, [go]);
  const directory = useDirectory(rt);

  // the Space's softphone, where it has telephony: Call in a person's row menu and in their profile dials from it
  const phone = usePhone();
  // Call from a person's row: the phone they set for teammates (their public profile), else a line that says there is none
  const callPerson = useCallback(
    (personId: string, name: string): void => {
      if (!phone) return;
      void Promise.resolve(rt.call("settings.public_of", { personId })).then(
        (o) => {
          const n = (o as { phone?: unknown } | null)?.phone;
          if (typeof n === "string" && n !== "") phone.dial(n);
          else setLine(`${name.split(/\s+/)[0] ?? name} has no phone teammates can call`);
        },
        () => setLine(`Could not call ${name.split(/\s+/)[0] ?? name}`),
      );
    },
    [phone, rt, setLine],
  );
  /* ---------- the sidebar: registered in the shell's shared place sidebar slot (collapse, search and the phone list are the slot's) ---------- */
  const side = useMemo(() => {
    const base = wireSidebar(rt, go);
    return {
      ...base,
      people: list.filter((p) => p.kind === "person" && p.id !== rt.me.id).map((p) => ({ id: p.id, name: p.name })),
      nav: {
        ...base.nav,
        ...(phone ? { callPerson } : {}),
        openTasks: () => act({ t: "tasks" }),
        openGoals: () => act({ t: "goals" }),
        ...(base.nav.openArtifacts ? { openArtifacts: () => act({ t: "artifacts" }) } : {}),
        openNotes: () => act({ t: "notes" }),
        takeNote: () => act({ t: "notes", take: true }),
        ...(openInNewTab ? { openNotesTab: () => openInNewTab("screen=chats.notes") } : {}),
        openNew: () => act({ t: "new" }),
        openNewAgent: () => act({ t: "agent-form" }),
        openGoal: (goalId: string) => rt.open({ subject: { type: "goal", id: goalId } }),
      },
      ...(rt.changes ? { changes: rt.changes } : {}),
    };
  }, [rt, go, act, list, openInNewTab, phone, callPerson]);

  /* ---------- the open chat ---------- */
  const recent = useLive<RecentOut>(rt.screens, "chats.sidebar", "recent", { filter: "all" });
  // A channel is opened by its id (the sidebar row, a new channel, Browse, a project's channel, a chat:channel link) but shown as its main thread: the thread capabilities refuse a channel id.
  // The id is turned into the thread here, once, for every way in; until then the middle waits, and a channel that cannot be read says so with Retry.
  const channelOpen =
    route.view === "chat" && route.threadId !== null && isChannelId(route.threadId) ? route.threadId : null;
  const [channelFailed, setChannelFailed] = useState<{ id: string; failure: LoadFailure } | null>(null);
  const [channelTry, setChannelTry] = useState(0);
  useEffect(() => {
    if (channelOpen === null) return undefined;
    const asked = channelOpen;
    let live = true;
    setChannelFailed(null);
    void channelThread(rt.call as (cap: string, input: unknown) => Promise<unknown>, asked).then((r) => {
      if (!live) return;
      if ("threadId" in r)
        act({
          t: "chat",
          threadId: r.threadId,
          ...(route.view === "chat" && route.focus ? { focus: route.focus } : {}),
        });
      else setChannelFailed({ id: asked, failure: r.failure });
    });
    return () => {
      live = false;
    };
  }, [channelOpen, channelTry, rt, act]); // eslint-disable-line react-hooks/exhaustive-deps
  const threadId = route.view === "chat" && channelOpen === null ? route.threadId : null;
  const thread = useLive<ThreadOut>(
    rt.screens,
    "chats.conversation",
    "thread",
    threadId === null ? null : { threadId },
  );
  if (thread.status === "ready" && threadId !== null) noteThreadKind(threadId, thread.data.thread.kind);
  const lead =
    thread.status === "ready" && threadId !== null
      ? (thread.data.thread.agents.find((a) => a.mode === "lead") ?? thread.data.thread.agents[0])
      : undefined;
  const leadId = lead?.agentId ?? rt.assistant.id;
  // agent computers run on a capable host: a Personal Space with none never asks for them and draws nothing about them
  const canRunComputers = useComputersAvailable(rt);
  const computers = useLive<ComputersOut>(
    rt.screens,
    "console.agent-computers",
    "computers",
    canRunComputers ? {} : null,
  );
  const computerOf = (agentId: string): string | undefined =>
    computers.status === "ready" ? computers.data.computers.find((c) => c.agentId === agentId)?.computerId : undefined;
  const leadComputer = computerOf(leadId);
  const leadAgent = useMemo(
    () => ({ agentId: leadId, name: nameOf(leadId), ...(leadComputer ? { computerId: leadComputer } : {}) }),
    [leadId, nameOf, leadComputer],
  );

  // A reply thread opened as a chat (a link, a notification, an old tab) opens beside its message instead; a task's thread opens on its task.
  const door =
    thread.status === "ready" && threadId !== null && thread.data.thread.threadId === threadId
      ? threadDoor(thread.data.thread)
      : null;
  useEffect(() => {
    if (door === null || threadId === null) return;
    if (door.t === "side") act({ t: "chat", threadId: door.parent, focus: door.messageId, side: threadId });
    else if (door.t === "task") act({ t: "task", taskId: door.taskId });
  }, [door?.t, threadId]); // eslint-disable-line react-hooks/exhaustive-deps
  const focus = route.view === "chat" ? route.focus : undefined;
  const focusN = route.view === "chat" ? route.focusN : undefined;
  const conv = useMemo(() => {
    if (threadId === null) return null;
    const wired = wireConversation(rt, go, {
      threadId,
      list,
      nameOf,
      leadId,
      fill,
      ...(focus ? { focus } : {}),
      ...(focusN ? { focusN } : {}),
    });
    // a task link in the chat opens beside it, where it was pressed
    const openBeside = (kind: string, id: string): void => {
      // Cmd-press (Ctrl on Windows), the middle button: the file, record or task opens as a tab beside this one, as the open rule says; a plain press opens it beside the chat
      const how = takeOpenHow();
      if (how !== "here") {
        openIn(how, () => wired.nav.openBeside(kind, id));
        return;
      }
      const thing = thingOf(kind, id);
      if (kind === "task") openSideTask(id);
      else if (thing !== null) {
        setSideTask(null);
        setThingTrail((t) => nextTrail(t, thing));
      } else wired.nav.openBeside(kind, id);
    };
    return {
      ...wired,
      nav: {
        ...wired.nav,
        openAgent: profile,
        openBeside,
        openSkills: (name: string) => {
          openSkills(name);
          selectedFor.current = threadId;
          act({ t: "pane-open" });
        },
        openDetails: (tid: string, mid: string) => replyDetails(tid, mid),
        openPaneTab: (tab: "crew" | "memory" | "skills" | "hooks" | "kept") => {
          setPaneTab(tab);
          setRightOn(null);
          selectedFor.current = threadId;
          go.openPane();
        },
        openHooks: (_tid: string, hookId?: string) => {
          setPaneTab("hooks");
          setHookSel(hookId ?? null);
          setRightOn(null);
          selectedFor.current = threadId;
          go.openPane();
        },
      },
    };
  }, [rt, go, threadId, list, nameOf, leadId, fill, focus, focusN, profile, openSideTask, replyDetails]);
  useEffect(() => {
    if (conv) onNav?.(conv.nav);
  }, [conv, onNav]);
  // the thread beside the chat: its parent box goes back to the message in the chat (on a phone the sheet steps aside first)
  const sideId = route.view === "chat" && threadId !== null ? (shown.side ?? null) : null;
  // the chat on screen (and the thread beside it) is not announced in the top bar: the person is reading it
  useEffect(() => {
    viewing.set(route.view === "chat" && threadId !== null ? [threadId, sideId ?? ""] : []);
    return () => viewing.set([]);
  }, [route.view, threadId, sideId]);
  const sideConv = useMemo(() => {
    if (sideId === null) return null;
    const wired = wireConversation(rt, go, { threadId: sideId, list, nameOf, leadId: rt.assistant.id, fill });
    return {
      ...wired,
      nav: {
        ...wired.nav,
        openAgent: profile,
        openThread: (id: string, messageId?: string) => {
          if (messageId) {
            if (narrow) go.closeSide();
            go.message(id, messageId);
          } else go.thread(id);
        },
      },
    };
  }, [rt, go, sideId, list, nameOf, fill, profile, narrow]);
  const conversationFor = useCallback(
    (id: string) => wireConversation(rt, go, { threadId: id, list, nameOf, leadId: rt.assistant.id, fill }),
    [rt, go, list, nameOf, fill],
  );
  const searchData = useMemo<SearchData>(
    () => ({
      call: rt.call,
      me: { id: rt.me.id, name: rt.me.name },
      nameOf,
      kindOf: (id) => (byId.get(id)?.kind === "agent" || id === rt.assistant.id ? "agent" : "person"),
      clock: rt.clock,
      query: route.view === "search" ? route.q : "",
      openMessage: go.message,
      openThread: go.chat,
      close: go.closeSearch,
      copy,
    }),
    [rt, nameOf, byId, route, go],
  );
  const terminal = useMemo(
    () => terminalData(rt, go, { agent: leadAgent, nameOf, newKey }),
    [rt, go, leadAgent, nameOf],
  );
  const paneCtx = useMemo(
    () => (threadId === null ? null : wirePane(rt, go, threadId, leadAgent, fill, terminal, nameOf)),
    [rt, go, threadId, leadAgent, fill, terminal, nameOf],
  );
  /* the pane's own actions: Poke runs a poked reply, Share opens the share sheet over the agent, Add to chat opens the Add sheet, Call dials from the softphone (phone, above) */
  const add = useAddSheet(
    {
      call: rt.call as (cap: string, input: unknown) => Promise<unknown>,
      me: { id: rt.me.id, name: rt.me.name },
      nameOf,
      newKey: () => newKey(),
      toast: (text) => setLine(text),
    },
    { copy },
  );
  const [shareAgent, setShareAgent] = useState<string | null>(null);
  const poke = useCallback(
    (agentId: string, thread: string): void => {
      void Promise.resolve(rt.call("threads.poke", pokeInput(thread, agentId))).then(
        () => setLine(`Poked ${nameOf(agentId)}`),
        (e: unknown) => {
          const m = (e as { message?: unknown } | null)?.message;
          setLine(`Could not poke ${nameOf(agentId)}${typeof m === "string" && m !== "" ? `: ${m}` : ""}`);
        },
      );
    },
    [rt, nameOf, setLine],
  );
  const paneFull = useMemo(
    () =>
      paneCtx === null ? null : { ...paneCtx, nav: { ...paneCtx.nav, poke, share: (id: string) => setShareAgent(id) } },
    [paneCtx, poke],
  );
  const rightTabNow = rightTabs.find((x) => x.key === rightOn);
  // The pane opens on the thing the chat is (K9): the other person in a one-to-one chat, the channel in a channel, the group in a group chat; an agent's chat keeps the agent. Once per chat and per opening, and
  // never over a choice the person made (a face they pressed, a hook line that asked for Hooks).
  const subject =
    thread.status === "ready" && threadId !== null && thread.data.thread.threadId === threadId
      ? paneSubject(thread.data.thread, rt.me.id, rt.assistant.id)
      : null;
  const subjectKey =
    subject === null
      ? null
      : subject.kind === "person"
        ? `profile:${subject.id}`
        : subject.kind === "agent"
          ? null
          : `chat:${threadId}`;
  useEffect(() => {
    const what = paneAction({
      paneOpen: shown.pane,
      hasSubject: subject !== null,
      threadId,
      settledFor: selectedFor.current,
      rightOn,
      autoTab: autoTab.current,
    });
    if (what === "clear") {
      selectedFor.current = null;
      if (autoTab.current !== null) {
        const k = autoTab.current;
        autoTab.current = null;
        setRightOn((on) => (on === k ? null : on));
        setRightTabs((t) => t.filter((x) => x.key !== k));
      }
      return;
    }
    if (what === "skip" || subject === null || threadId === null) return;
    selectedFor.current = threadId;
    const old = autoTab.current;
    if (what === "keep") return; // the person chose something else to look at: leave it
    if (old !== null && old !== subjectKey) setRightTabs((t) => t.filter((x) => x.key !== old)); // the last chat's person or details goes; the new one takes its place
    if (subject.kind === "person") {
      profile(subject.id, true);
      autoTab.current = `profile:${subject.id}`;
    } else {
      // an agent's chat, a group and a channel keep the chat's own pane (Crew, Threads, Files ... and People in a channel): who is here is a tab of it, not a tab that opens over it (G5)
      setRightOn(null);
      autoTab.current = null;
    }
  }, [shown.pane, subject?.kind, subjectKey, threadId]); // eslint-disable-line react-hooks/exhaustive-deps
  const paneKind: PaneKind =
    subject === null
      ? "agent"
      : subject.kind === "person"
        ? "dm"
        : subject.kind === "channel"
          ? "channel"
          : subject.kind === "group"
            ? thread.status === "ready" && thread.data.thread.agents.length > 0
              ? "group"
              : "channel"
            : "agent";
  const agentTabId =
    rightTabNow && (rightTabNow.kind === "agent" || rightTabNow.kind === "assistant") ? rightTabNow.id : null;
  const agentTabData = useMemo(
    () =>
      paneFull === null || agentTabId === null
        ? null
        : {
            ...paneFull,
            agent: {
              agentId: agentTabId,
              name: nameOf(agentTabId),
              ...(computerOf(agentTabId) ? { computerId: computerOf(agentTabId) as string } : {}),
            },
          },
    [paneFull, agentTabId, nameOf, computers],
  );

  /* ---------- the other pages ---------- */
  const importedData = useMemo<ImportedData>(
    () => ({ call: rt.call, clock: rt.clock, spaceId: rt.space.id, assistantId: rt.assistant.id, openChat: go.chat }),
    [rt, go],
  );
  const helperId = route.view === "helper" ? route.threadId : "";
  const helper = useMemo(() => {
    const h = helperData(rt, go, helperId, nameOf);
    return {
      ...h,
      nav: {
        ...h.nav,
        openHooks: (hookId: string) => {
          setPaneTab("hooks");
          setHookSel(hookId);
          setRightOn(null);
          go.openPane();
        },
      },
    };
  }, [rt, go, helperId, nameOf]);
  const agentId = route.view === "agent" ? route.agentId : "";
  const agentQ = useLive<AgentOut>(rt.screens, "chats.agent-page", "agent", agentId !== "" ? { agentId } : null);
  const agentRow = agentQ.status === "ready" && agentId !== "" ? agentQ.data.agent : null;
  const agentComputer = computerOf(agentId);
  // a terminal row on the agent's page opens the same full-screen terminal as beside a chat
  const agentTerminal = useMemo(
    () =>
      terminalData(rt, go, {
        agent: { agentId, name: agentId === rt.assistant.id ? rt.assistant.name : (agentRow?.name ?? nameOf(agentId)) },
        nameOf,
        newKey,
      }),
    [rt, go, agentId, agentRow, nameOf],
  );
  const agentPage = useMemo(
    () =>
      agentPageData(rt, go, {
        agent: {
          agentId,
          name: agentId === rt.assistant.id ? rt.assistant.name : (agentRow?.name ?? nameOf(agentId)),
          ...(agentComputer ? { computerId: agentComputer } : {}),
        },
        canEdit: agentRow !== null && agentRow.ownerId === rt.me.id,
        nameOf,
        fill,
        terminal: agentTerminal,
      }),
    [rt, go, agentId, agentRow, agentComputer, nameOf, fill, agentTerminal],
  );

  /* ---------- the middle ---------- */
  let main: ReactElement;
  if (route.view === "tasks")
    main = (
      <TasksPage
        rt={rt}
        openTask={go.task}
        openAgent={(id) => go.agent(id)}
        openChat={(text) => rt.open({ screen: "chats.ask", args: { with: "assistant", first: text } })}
        {...(window ? { window } : {})}
      />
    );
  else if (route.view === "task")
    main = (
      <TaskDetail
        key={route.taskId}
        rt={rt}
        taskId={route.taskId}
        conversationFor={conversationFor}
        openTask={go.task}
        openAgent={(id) => go.agent(id)}
        openChat={(id) => rt.open({ screen: "chats.conversation", args: { threadId: id } })}
        back={() => act({ t: "tasks" })}
      />
    );
  else if (route.view === "project")
    main = (
      <ProjectScreen
        key={route.projectId}
        rt={rt}
        projectId={route.projectId}
        tab={route.tab}
        onTab={(tab) => act({ t: "project", projectId: route.projectId, tab })}
      />
    );
  else if (route.view === "goals")
    main = (
      <GoalsPage
        call={rt.call as (cap: string, input: unknown) => Promise<unknown>}
        changes={rt.changes}
        now={rt.clock().now}
        me={rt.me.id}
        nameOf={nameOf}
        openGoal={(id) => act({ t: "goal", goalId: id })}
        agents={list.filter((p) => p.kind === "agent").map((p) => ({ agentId: p.id, name: p.name }))}
        assistantId={rt.assistant.id}
      />
    );
  else if (route.view === "goal")
    main = (
      <GoalPage
        key={route.goalId}
        goalId={route.goalId}
        call={rt.call as (cap: string, input: unknown) => Promise<unknown>}
        changes={rt.changes}
        me={rt.me.id}
        nameOf={nameOf}
        clock={rt.clock}
        conversationFor={conversationFor}
        openTask={go.task}
        openAgent={(id) => go.agent(id)}
        openFolder={(id) => rt.open({ subject: { type: "folder", id } })}
        openFile={(id) => rt.open({ subject: { type: "file", id } })}
        fill={(t) => fill.set(t)}
        directory={pickList}
      />
    );
  else if (route.view === "search") main = <SearchPage key={route.q} data={searchData} />;
  else if (route.view === "needs")
    main = (
      <TasksPage
        rt={rt}
        openTask={go.task}
        openAgent={(id) => go.agent(id)}
        openChat={(text) => rt.open({ screen: "chats.ask", args: { with: "assistant", first: text } })}
        {...(window ? { window } : {})}
      />
    );
  else if (route.view === "imported")
    main = <ImportedSession key={route.conversationId} conversationId={route.conversationId} data={importedData} />;
  else if (route.view === "helper")
    main = helperId === "" ? <HelperChatLoading /> : <HelperChat key={helperId} data={helper} />;
  else if (route.view === "agent")
    main =
      agentId === "" ? (
        <AgentPageLoading />
      ) : (
        // an agent in Trash says so, calmly, with Restore; any other agent is its page
        <AgentInTrash
          key={agentId}
          agentId={agentId}
          call={rt.call as (cap: string, input: unknown) => Promise<unknown>}
          fallback={
            <AgentPage
              key={agentId}
              data={agentPage}
              {...(route.tab ? { initialTab: route.tab } : {})}
              {...(window ? { window } : {})}
            />
          }
        />
      );
  else if (route.view === "agent-form")
    main = (
      <AgentForm
        key={route.agentId ?? "new"}
        agentId={route.agentId}
        call={rt.call as (cap: string, input: unknown) => Promise<unknown>}
        newKey={newKey}
        onDone={(id) => {
          if (formTab.current) closeSelf?.();
          go.agentChat(id);
        }}
        onCancel={() => act({ t: "new" })}
        say={setLine}
        openVault={() => rt.open({ screen: "vault.providers" })}
        {...(rt.space.kind === "personal"
          ? {}
          : { sharing: { directory, meName: rt.me.name, meId: rt.me.id, nameOf, spaceName: rt.space.name } })}
      />
    );
  else if (route.view === "artifacts")
    main = (
      <NotesArtifactsFrame
        tab="artifacts"
        onTab={() => act({ t: "notes" })}
        remember={(t) => rememberNotesTab(t, rt.call)}
      >
        <ArtifactsPage rt={rt} />
      </NotesArtifactsFrame>
    );
  else if (route.view === "artifact")
    main = (
      <ArtifactView
        key={route.artifactId}
        rt={rt}
        artifactId={route.artifactId}
        share={route.share === true}
        back={() => act({ t: "artifacts" })}
        gone={() => act({ t: "artifacts" })}
      />
    );
  else if (route.view === "notes") {
    const page = (
      <NotesPage
        rt={rt}
        nameOf={nameOf}
        noteId={route.noteId ?? null}
        {...(route.take ? { takeNonce: route.take } : {})}
        {...(notesInitial ? { initial: notesInitial } : {})}
      />
    );
    main = route.noteId ? (
      page
    ) : (
      <NotesArtifactsFrame
        tab="notes"
        onTab={() => act({ t: "artifacts" })}
        remember={(t) => rememberNotesTab(t, rt.call)}
      >
        {page}
      </NotesArtifactsFrame>
    );
  } else if (route.view === "new" && !allows(rt, GATE.newChat)) {
    // a guest of a channel or two starts no chats (chat.start is refused them): the start is a line about where to go, and on a phone the list itself
    main = (
      <View testID="chats-guest-start" style={{ flex: 1, minHeight: 0 }}>
        {stacked ? (
          <ChatsSidebar data={side} open={openKey} {...(window ? { window } : {})} />
        ) : (
          <View style={{ flex: 1, alignItems: "center", justifyContent: "center", padding: 24 }}>
            <Text style={{ fontSize: 15, fontWeight: "600", color: "var(--ink)" as string }}>
              Pick a channel to read and reply
            </Text>
            <Text style={{ fontSize: 13, color: "var(--ink-3)" as string, paddingTop: 6, textAlign: "center" }}>
              The channels you were added to are on the left.
            </Text>
          </View>
        )}
      </View>
    );
  } else if (route.view === "new") {
    main = (
      <Landing
        key={route.with?.agentId ?? "new"}
        {...(route.with ? { startWith: { id: route.with.agentId, name: route.with.name } } : {})}
        rt={rt}
        nameOf={nameOf}
        kindOf={(id) => (byId.get(id)?.kind === "agent" || id === rt.assistant.id ? "agent" : "person")}
        openChat={go.chat}
        openTasks={() => act({ t: "tasks" })}
        openNeed={(id) => go.needs(id)}
        openProfile={profile}
        fill={(t) => fill.set(t)}
        newKey={newKey}
        say={setLine}
        {...(onTitle ? { title: onTitle } : {})}
        {...(stacked ? { list: <ChatsSidebar data={side} open={openKey} {...(window ? { window } : {})} /> } : {})}
      />
    );
  }
  // an Ask or a chat that opens with the person's own first message (Home's Ask, a task, a project, an agent): his words and the working mark are on screen while the thread is found or made
  else if (asking !== null && (asking.agentId === "assistant" ? rt.assistant.id : asking.agentId) === NO_AGENT_ID)
    main = (
      <View style={{ padding: 24, gap: 8 }} testID="chats-no-agent">
        <Text style={{ color: "var(--ink-2)" as string }}>{NO_AGENT_LINE}</Text>
        {asking.first ? <Text style={{ color: "var(--ink-3)" as string }}>{asking.first}</Text> : null}
      </View>
    );
  else if (asking !== null && asking.first)
    main = (
      <PendingChat
        title={asking.heading ?? firstWords(asking.first)}
        text={asking.first}
        files={[]}
        lead={asking.agentId === "assistant" ? rt.assistant.name : nameOf(asking.agentId)}
        phase="sending"
      />
    );
  else if (conv) {
    const work = thread.status === "ready" ? workOf(thread.data.thread) : null;
    const live = {
      ...conv,
      tail: (
        <ChatWork
          rt={rt}
          threadId={conv.threadId}
          nameOf={nameOf}
          openTask={openSideTask}
          openProfile={(who) => {
            if (who.kind === "agent") go.agent(who.id);
            else rt.open({ subject: { type: "contact", id: who.id } });
          }}
        />
      ),
    };
    main =
      work && width >= WORKSPACE_MIN_W ? (
        <Workspace rt={rt} work={work}>
          <Conversation key={conv.threadId} data={live} />
        </Workspace>
      ) : (
        <Conversation key={conv.threadId} data={live} />
      );
  } else if (channelOpen !== null && channelFailed?.id === channelOpen)
    main = (
      <LoadFailed
        what="this channel"
        failure={channelFailed.failure}
        onRetry={() => setChannelTry((n) => n + 1)}
        testID="channel-failed"
      />
    );
  else
    main = (
      <ConversationLoading
        {...(route.view === "chat" && route.threadId
          ? { threadId: route.threadId, early: { key: route.threadId, me: rt.me.id } }
          : {})}
      />
    );

  /* ---------- the right ---------- */
  const rightTab = rightTabs.find((t) => t.key === rightOn);
  const rightSpecs = rightTabs.map((t) => ({
    key: t.key,
    title: t.title,
    ...(t.kind === "details" || t.kind === "chat"
      ? {}
      : { lead: <Avatar {...avatarOf({ id: t.id, name: nameOf(t.id), kind: t.kind })} size={16} /> }),
  }));
  const rightBody =
    rightTab?.kind === "chat" ? (
      <ChatDetails
        key={rightTab.key}
        threadId={rightTab.id}
        call={rt.call as (cap: string, input: unknown) => Promise<unknown>}
        nameOf={nameOf}
        meId={rt.me.id}
        openProfile={profile}
      />
    ) : rightTab?.kind === "details" ? (
      <ReplyDetailsPane
        key={`details:${rightTab.id}`}
        messageId={rightTab.id}
        details={{
          read: (mid) => readReplyDetails(rt.call as Call, rightTab.threadId ?? "", mid),
          open: (mid) => replyDetails(rightTab.threadId ?? "", mid),
          meId: rt.me.id,
          nameOf,
        }}
        copy={(text, what) => {
          copy(text);
          setLine(`Copied the ${what}`);
        }}
      />
    ) : rightTab ? (
      <ProfilePane
        key={rightTab.key}
        tab={rightTab}
        name={nameOf(rightTab.id)}
        call={rt.call as (cap: string, input: unknown) => Promise<unknown>}
        onMessage={() => {
          if (rightTab.kind === "person")
            void Promise.resolve(
              rt.call("chat.start", {
                kind: "chat",
                agentIds: [],
                personId: rightTab.id,
                idempotencyKey: `dm_${rightTab.id}`,
              }),
            ).then(
              (o) => {
                const id = (o as { thread?: { threadId?: string } }).thread?.threadId;
                if (id) go.chat(id);
              },
              () => setLine("Could not start the chat. Try again."),
            );
          else go.agentChat(rightTab.id);
        }}
        onMention={() => fill.set(`@${nameOf(rightTab.id)} `)}
        onEdit={() => act({ t: "agent-form", agentId: rightTab.id })}
        agentPane={agentTabData}
        person={{
          now: Date.now,
          nameOf,
          meId: rt.me.id,
          ...(phone ? { dial: (n: string) => phone.dial(n) } : {}),
          ...(threadId !== null ? { onAdd: () => add.open({ threadId }) } : {}),
          openThread: (id) => go.thread(id),
          openFile: (id) => rt.open({ subject: { type: "file", id } }),
          openProject: (id) => rt.open({ subject: { type: "project", id } }),
          ...(chatShown !== null ? { threadId: chatShown } : {}),
          openTask: openSideTask,
          copy: (text) => {
            copy(text);
            setLine("Copied the name");
          },
        }}
      />
    ) : null;
  let right: ReactElement | null = null;
  const beside =
    sideId !== null && sideConv !== null ? (
      <ThreadSide
        key={sideId}
        rt={rt}
        threadId={sideId}
        data={sideConv}
        narrow={narrow}
        onClose={go.closeSide}
        say={setLine}
      />
    ) : null;
  if (beside !== null && !narrow) {
    right = (
      <View testID="chats-thread-side" style={st.pane}>
        {beside}
      </View>
    );
  } else if (thingTrail.length > 0 && route.view === "chat" && shown.terminalId === null) {
    right = (
      <ThingPane
        rt={rt}
        trail={thingTrail}
        narrow={narrow}
        onBack={() => setThingTrail((t) => t.slice(0, -1))}
        onClose={() => setThingTrail([])}
        onOpenTab={(t) => {
          setThingTrail([]);
          openIn("tab", () => rt.open({ subject: { type: t.type, id: t.id } }));
        }}
      />
    );
  } else if (sideTask !== null && route.view === "chat" && shown.terminalId === null) {
    // a task pressed in a chat opens beside it, in the right pane; Open full page takes it to its own page
    right = (
      <View testID="chats-task-pane" style={narrow ? st.terminalFull : st.pane}>
        <SidePane
          paneKey="chats-task-pane"
          toggle={{ open: true, onPress: () => setSideTask(null) }}
          title="Task"
          tabs={[{ key: "task", title: "Task" }]}
          activeTab="task"
          onCloseTab={() => setSideTask(null)}
          defaultWidth={460}
        >
          <TaskDetail
            key={sideTask}
            rt={rt}
            taskId={sideTask}
            rail={false}
            conversationFor={conversationFor}
            openTask={openSideTask}
            openAgent={(id) => go.agent(id)}
            openChat={(id) => go.chat(id)}
            openFull={(id) => {
              setSideTask(null);
              act({ t: "task", taskId: id });
            }}
          />
        </SidePane>
      </View>
    );
  } else if (shown.terminalId !== null) {
    right = (
      <View testID="chats-terminal" style={narrow ? st.terminalFull : st.terminal}>
        <SidePane
          paneKey="chats-terminal"
          toggle={{ open: true, onPress: () => go.closeTerminal() }}
          title="Terminal"
          tabs={[{ key: "terminal", title: "Terminal", icon: TERMINAL_ICON }]}
          activeTab="terminal"
          onCloseTab={() => go.closeTerminal()}
          defaultWidth={TERMINAL_W}
        >
          <TerminalTab key={shown.terminalId} data={terminal} terminalId={shown.terminalId} />
        </SidePane>
      </View>
    );
  } else if (shown.pane && paneCtx && route.view === "chat") {
    right = (
      <View style={st.pane}>
        <AgentPane
          data={paneFull ?? paneCtx}
          open
          kind={paneKind}
          {...(paneKind === "channel" && threadId !== null
            ? {
                people: (
                  <ChatDetails
                    key={`people:${threadId}`}
                    threadId={threadId}
                    call={rt.call as (cap: string, input: unknown) => Promise<unknown>}
                    nameOf={nameOf}
                    meId={rt.me.id}
                    openProfile={profile}
                  />
                ),
              }
            : {})}
          onToggle={go.togglePane}
          {...(paneTab ? { tab: paneTab } : {})}
          onTab={(t: TabKey) => {
            setPaneTab(t);
            setRightOn(null);
            selectedFor.current = threadId;
          }}
          hookSel={hookSel}
          {...(window ? { window } : {})}
          extra={{
            tabs: rightSpecs,
            active: rightOn,
            onSelect: setRightOn,
            onClose: closeRight,
            body: rightBody,
            ...(autoTab.current !== null && rightSpecs.some((x) => x.key === autoTab.current)
              ? { first: autoTab.current }
              : {}),
          }}
        />
      </View>
    );
  } else if (rightOn !== null && narrow) {
    // a profile on a phone is a full-screen page with a back arrow and the name, over the bottom nav (PhoneProfile)
    const t = rightTab;
    right = (
      <PhoneProfile
        title={
          t === undefined
            ? "Profile"
            : t.kind === "details" || t.kind === "chat"
              ? t.title
              : nameOf(t.id)
        }
        onBack={() => closeRight(rightOn)}
      >
        {rightBody}
      </PhoneProfile>
    );
  } else if (rightOn !== null) {
    right = (
      <View style={st.pane}>
        <SidePane
          paneKey="chats-right-pane"
          toggle={{ open: true, onPress: () => setRightOn(null) }}
          title="Profile"
          tabs={rightSpecs}
          activeTab={rightOn}
          onSelectTab={setRightOn}
          onCloseTab={closeRight}
          defaultWidth={372}
        >
          {rightBody}
        </SidePane>
      </View>
    );
  }

  // the project's page frames its channel's chat
  if (projectChat && projectView && !pjReady)
    main = (
      <ProjectScreen
        key={projectView.projectId}
        rt={rt}
        projectId={projectView.projectId}
        tab={projectView.tab}
        onTab={(tab) => act({ t: "project", projectId: projectView.projectId, tab })}
        chatSlot={<ConversationLoading early={{ key: `pj:${projectView.projectId}`, me: rt.me.id }} />}
      />
    );
  else if (projectChat && projectView && (route.view === "chat" || route.view === "new"))
    main = (
      <ProjectScreen
        key={projectView.projectId}
        rt={rt}
        projectId={projectView.projectId}
        tab={projectView.tab}
        onTab={(tab) => act({ t: "project", projectId: projectView.projectId, tab })}
        chatSlot={
          pjChannel?.channelId === "" && pjChannel.notIn ? (
            <ProjectChatGate
              projectId={projectView.projectId}
              me={rt.me.id}
              owner={rt.companyOwner === true}
              call={rt.call as (cap: string, input: unknown) => Promise<unknown>}
              onJoined={() => setPjTick((n) => n + 1)}
            />
          ) : pjChannel?.channelId === "" && pjChannel.why ? (
            <View testID="project-chat-unavailable" style={{ padding: 24 }}>
              <Text
                style={{ fontSize: 13, color: "var(--ink-3)" }}
              >{`This project's chat is not available to you: ${pjChannel.why}`}</Text>
            </View>
          ) : (
            main
          )
        }
        {...(pjChannel?.title ? { title: pjChannel.title } : {})}
      />
    );
  const showMain = !(narrow && right !== null);
  return (
    <CrewProvider
      call={rt.call as (cap: string, input: unknown) => Promise<unknown>}
      threadId={threadId ?? ""}
      shown={placeShown}
    >
      <SessionProvider threadId={threadId ?? ""}>
        <View testID="chats-place" ref={placeRef as never} style={st.row}>
          <ChatsSidebarSlot data={side} open={openKey} {...(window ? { window } : {})} />
          {showMain ? (
            <View testID="chats-main" style={st.main}>
              <View style={st.fill}>{main}</View>
            </View>
          ) : null}
          <CrewSide
            fallback={right}
            nameOf={nameOf}
            openHelper={(id) => go.thread(id)}
            narrow={narrow}
            terminal={terminal}
          />
          {narrow ? beside : null}
          {add.element}
          {shareAgent !== null ? (
            <AgentShareHost
              agentId={shareAgent}
              name={nameOf(shareAgent)}
              call={rt.call as (cap: string, input: unknown) => Promise<unknown>}
              newKey={newKey}
              say={setLine}
              sharing={{ directory, meName: rt.me.name, meId: rt.me.id, nameOf }}
              onClose={() => setShareAgent(null)}
            />
          ) : null}
          <Layer
            shown={shown}
            rt={rt}
            go={go}
            nameOf={nameOf}
            list={list}
            counter={counter}
            terminal={terminal}
            window={window}
          />
          {/* the agent's desk (rightpane/Desk.tsx): a full view or a small live picture over the chat, opened from the Computer tab */}
          <DeskHost />
        </View>
      </SessionProvider>
    </CrewProvider>
  );
}

/* ---------- the layer over the place ---------- */

function Layer({
  shown,
  rt,
  go,
  nameOf,
  list,
  counter,
  terminal,
  window,
}: {
  shown: Shown;
  rt: ShellRuntime;
  go: Go;
  nameOf: (id: string) => string;
  list: readonly Principal[];
  counter: CaptureCounter;
  terminal: ReturnType<typeof terminalData>;
  window: VirtualWindow | undefined;
}): ReactElement | null {
  const l = shown.layer;
  if (l === null) return null;
  switch (l.kind) {
    case "computer":
      return (
        <ComputerLayer
          key={l.computerId}
          rt={rt}
          go={go}
          nameOf={nameOf}
          list={list}
          counter={counter}
          computerId={l.computerId}
          chat={l.chat}
        />
      );
    case "recording":
      return (
        <RecordingLayer
          key={l.recordingId}
          rt={rt}
          go={go}
          nameOf={nameOf}
          list={list}
          counter={counter}
          recordingId={l.recordingId}
        />
      );
    case "connect":
      return <ConnectOutsideAgent call={rt.call as ConnectProps["call"]} onClose={go.closeLayer} say={go.say} />;
    case "all-agents":
      return (
        <AllAgents
          screens={rt.screens}
          space={{ name: rt.space.name }}
          x={l.x}
          y={l.y}
          onChat={go.agentChat}
          onOpenPage={(id) => go.agent(id)}
          onCreate={(name) =>
            Promise.resolve(rt.call("agents.create", { name, idempotencyKey: newKey() })).then(
              (o) => (o as { agent: { agentId: string } }).agent.agentId,
            )
          }
          onClose={go.closeLayer}
          {...(window ? { window } : {})}
        />
      );
    case "terminals":
      return <TerminalList data={terminal} x={l.x} y={l.y} onClose={go.closeLayer} {...(window ? { window } : {})} />;
    case "rules":
      return <TerminalRules data={terminal} onClose={go.closeLayer} />;
  }
}

/** The chat with the agent, drawn beside the screen while the popup's chat icon is on. */
function AgentChat({
  rt,
  go,
  agentId,
  list,
}: {
  rt: ShellRuntime;
  go: Go;
  agentId: string;
  list: readonly Principal[];
}): ReactElement {
  const [threadId, setThreadId] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void chatWith(rt, agentId).then((id) => {
      if (alive && id) setThreadId(id);
    });
    return () => {
      alive = false;
    };
  }, [rt, agentId]);
  const data = useMemo(() => {
    if (threadId === null) return null;
    const actions: ChatsActions = {
      openThread: (id) => go.thread(id),
      togglePane: () => undefined,
      openAgentChat: (id) => go.agentChat(id),
      fillComposer: () => undefined,
    };
    return conversationData(rt, actions, threadId, list);
  }, [rt, go, threadId, list]);
  return data ? <Conversation key={data.threadId} data={data} /> : <ConversationLoading />;
}

function ComputerLayer({
  rt,
  go,
  computerId,
}: {
  rt: ShellRuntime;
  go: Go;
  nameOf: (id: string) => string;
  list: readonly Principal[];
  counter: CaptureCounter;
  computerId: string;
  chat: boolean;
}): ReactElement {
  const q = useLive<ComputerOut>(rt.screens, "chats.computer-popup", "computer", { computerId });
  const agentId = q.status === "ready" ? q.data.computer.agentId : "";
  // The single-computer popup is no longer a place a person lands: a link, a card or a route that names a computer opens its agent's Computer tab (Terminal and Browser), the one place for it (owner ruling 6 Nov 2026)
  useEffect(() => {
    if (agentId !== "") go.agent(agentId, "computer");
  }, [go, agentId]);
  return <ComputerPopupLoading />;
}

/** The recording sheet: the popup's own sheet, opened on a recording that was stopped, asking what the agent should do with it. */
function RecordingLayer({
  rt,
  go,
  nameOf,
  list,
  counter,
  recordingId,
}: {
  rt: ShellRuntime;
  go: Go;
  nameOf: (id: string) => string;
  list: readonly Principal[];
  counter: CaptureCounter;
  recordingId: string;
}): ReactElement {
  const q = useLive<RecordingOut>(rt.screens, "chats.recording-sheet", "recording", { recordingId });
  const rec = q.status === "ready" ? q.data.recording : null;
  const data = useMemo(
    () =>
      rec === null
        ? null
        : popupData(rt, go, {
            computerId: rec.computerId,
            agent: { agentId: rec.agentId, name: nameOf(rec.agentId) },
            counter,
            renderChat: (a) => <AgentChat rt={rt} go={go} agentId={a.agentId} list={list} />,
          }),
    [rt, go, rec, nameOf, counter, list],
  );
  if (data === null || rec === null) return <ComputerPopupLoading />;
  return (
    <ComputerPopup
      data={data}
      initial={{
        sheet: { recording: rec, capture: NO_CAPTURE, secs: Math.max(1, Math.round((rec.durationMs ?? 0) / 1000)) },
      }}
    />
  );
}

const st = StyleSheet.create({
  row: { flex: 1, flexDirection: "row", minHeight: 0, backgroundColor: "var(--win)" as string },
  main: { flex: 1, minWidth: 0, minHeight: 0 },
  // No pixel width on the wrappers: the SidePane inside owns its width (dragged, remembered), so the wrapper must follow it.
  pane: { minHeight: 0 },
  fill: { flex: 1, minHeight: 0 },
  terminal: { minHeight: 0 },
  terminalFull: { flex: 1, minWidth: 0, minHeight: 0 },
});
