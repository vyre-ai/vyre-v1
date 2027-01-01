// The conversation (spec 3.2 Chats, 2.5, 4.13, 4.6): the middle of the Chats place. A header with the thread's title, the faces of its agents with their mode marks (a press opens that
// agent's mode menu), Helpers while any run, Stop and Stop all while any work, the pane toggle and a menu. Under it the last 50 messages (older ones stream in on request), the agent's
// work folded into one line, and the shared composer with its who-will-reply line. A send shows on the page in the same frame, before chat.post answers; while an agent works, a plain
// send queues for its next step and Interrupt sends it now.
import { draftOf, scopeOf, setDraft } from "./drafts.ts";
import { EarlyComposer } from "./EarlyComposer.tsx";
import type { EarlyDraft } from "./EarlyComposer.tsx";
import { useFrameStore } from "./frame.ts";
import type { FrameControls, FrameStore } from "./frame.ts";
import { foldHelperRows, groupHelperStrips, hideCrewPosts, mergeCrewAnswer, stripFromCoders } from "./helper-rows.ts";
import { isLong, sessionItems, withFolded } from "../session/model.ts";
import { isCardAnswer, isSigninAnswerLine } from "./model.ts";
import { Dialog } from "../../../../../../ui/src/Dialog/index.tsx";
import { RewindCard, RewindWatch } from "../rewind/RewindCard.tsx";
import type { ActiveRewind } from "../rewind/model.ts";
import { SessionPublisher } from "../session/Publisher.tsx";
import { useCrew } from "../crew/context.tsx";
import { routeAt } from "../crew/run/model.ts";
import { LiveSubagents } from "../crew/live.tsx";
import {
  counts as crewCounts,
  crewChipOf,
  faceSeed,
  liveSubagents,
  nameOf as crewNameOf,
  subagentIdsOf,
  totalsOf,
} from "../crew/model.ts";
import { CrewBlock } from "../session/CrewBlock.tsx";
import { CrewIsland, WorkIsland, blocksActivity } from "../crew/island.tsx";
import { BackgroundLine } from "../crew/background-line.tsx";
import { AlsoToChat } from "../crew/also.tsx";
import { readReplyDetails } from "../details/read.ts";
import type { Call } from "../details/read.ts";
import { DECIDED_LINE, isDecided } from "../../../shell/decided.ts";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { ReactElement } from "react";
import { injectCss } from "../../../../../../ui/src/theme/css.ts";
import { COLUMN, RADIUS, gutterFits } from "../../../../../../ui/src/tokens/calm.ts";
import { GutterContext } from "./gutter.ts";
import { Platform, Pressable, StyleSheet, Text, TextInput, useWindowDimensions, View } from "react-native";
import type { ComposerSend, ListItem } from "../../../../../../ui/src/Composer/index.tsx";
import { DeferredComposer as Composer } from "../../../../../../ui/src/Composer/Deferred.tsx";
import { Avatar } from "../../../../../../ui/src/Avatar/index.tsx";
import { useMenu } from "../../../../../../ui/src/Menu/index.tsx";
import { DropRoute } from "../../../../../../ui/src/FileDrop/index.tsx";
import type { TransferLike } from "../../../../../../ui/src/FileDrop/index.tsx";
import { useRunsOn } from "./RunsOn.tsx";
import { ReactionPicker } from "./ReactionPicker.tsx";
import type { MenuEntry } from "../../../../../../ui/src/Menu/index.tsx";
import { States } from "../../../../../../ui/src/States/index.tsx";
import { Feed } from "../../../../../../ui/src/stream/index.ts";
import { Quiet } from "../../../../../../ui/src/States/Quiet.tsx";
import type { CapMap } from "../../../../../../generated/types.ts";
import type { BlockHost } from "../../../../../../ui/src/blocks/impl-a/index.tsx";
import { Face } from "../needsyou/parts.tsx";
import { droppedOf, sharedLine, shareWithAgents, undoShare } from "./dropshare.ts";
import {
  ConversationDataProvider,
  useConversationData,
  useOnline,
  useOptionalConversationData,
  useScreenQuery,
} from "./data.tsx";
import type { ConversationData, ConversationNav } from "./data.tsx";
import * as act from "./actions.ts";
import { newDelegates, stableActions } from "./stable-actions.ts";
import { ChatMemoryProvider } from "../memory/thread.tsx";
import { keepItem, weave } from "../tasks/activity.ts";
import { useMemoryEntries } from "../memory/menu.tsx";
import { MessageView } from "./MessageView.tsx";
import { QueueWatch } from "./QueueWaiting.tsx";
import { QueueLine } from "./queue-line.tsx";
import { CatchUpLine } from "./catch-up.tsx";
import { AsideList } from "./Aside.tsx";
import type { AsideItem } from "./Aside.tsx";
import { commandItems, lastActionable, runSlash } from "./commands.ts";
import type { CardSpec, CommandResult } from "./command-result.ts";
import { CommandCard } from "./CommandCard.tsx";
import { ACTION_NOTICE_MS, notices } from "../../../shell/noticeslot/model.ts";
import { useEscapeLayer } from "../../../../../../ui/src/Overlay/escape.ts";
import { useNoticeLive } from "../../../shell/noticeslot/use-notice.ts";
import type { CommandEnv } from "./commands.ts";
import { parseSlash } from "../../../../../../lib/chat-commands.ts";
import { PICKED } from "../../../../../../lib/choices.ts";
import { agentForPerson } from "../../../../../../lib/words/agent-name.ts";
import { pluginNames } from "./commands.ts";
import { composerSuggest, previewOf } from "./suggest.ts";
import { ThreadParent } from "./ThreadParent.tsx";
import { replySummaries } from "./replies.ts";
import type { ReplySummary } from "./replies.ts";
import type { LiveQuery } from "../../../../../../client/src/index.ts";
import { useAddSheet } from "../addsheet/index.ts";
import { useChatViewing, useOpenPublished } from "./artifact-open.ts";
import { QuestionIsland } from "./QuestionIsland.tsx";
import { islandView, openQuestions } from "./island.ts";
import { useCardsInView } from "./use-cards-in-view.ts";
import {
  ChatBrain,
  compactChat,
  entryOf,
  modeOf,
  prettyModel,
  setChatMode,
  stripAgents,
  useAccounts,
  usePickUnavailable,
  useUsage,
} from "./brain.tsx";
import type { ChatMode } from "../../../../../../ui/src/Composer/index.tsx";
import { useConnectVersion } from "../../../shell/connect/context.ts";
import { windowAround } from "./focus.ts";
import type { MessageActions } from "./MessageView.tsx";
import { Glyph, IconButton, PeopleCount, RenameField, TextButton } from "./parts.tsx";
import { CONTINUE_TEXT, DEFAULT_AGENT_HOPS, limitOf, parkedAtLimit, parkedLine } from "./hops.ts";
import { addedAgentMentions, askPost, pickerAgents, unansweredOwn, nobodyLeads } from "./askagent.ts";
import { notInChatLine } from "./notinchat.ts";
import { NotInChatBar } from "./NotInChatBar.tsx";
import { DeleteAsk } from "./DeleteAsk.tsx";
import { MemorySwitch, SWITCH_LABEL, chatMemory, flipChatMemory } from "./memory-switch.tsx";
import { PICK_NOTE, PICK_TITLE, SWITCH_NOTE, SWITCH_TITLE, hasPickSwitch, hasSwitch, repliesOf } from "../thread-replies/model.ts";
import { usePickSwitch, useReplySwitch } from "../thread-replies/ThreadSwitch.tsx";
import type { AgentMeta } from "./askagent.ts";
import { useMobileBack } from "../../../mobile/shell/back.ts";
import { offlineLine } from "../agentpage/model.ts";
import {
  ASK_FAILED,
  CONNECT_YOURS,
  NO_AI_LINE,
  SET_SPACE_KEY,
  aiHelp,
  aiReady,
  askForAi,
  askLabel,
  askedLine,
  whoCanAddLine,
} from "./ai-ready.ts";
import { useFollow } from "./use-follow.ts";
import type { AiHelp, AiReady } from "./ai-ready.ts";
import { useOpenConnect } from "../../../shell/connect/context.ts";
import { CHAPTER_MIN, ChapterHead, ChapterLayer, ChapterRail, ownSeq, usedTerminal } from "./chapters/index.ts";
import {
  WINDOW,
  beforeCursor,
  byOrder,
  collect,
  keyAlreadyUsed,
  withUploaded,
  afterFailure,
  ghostMessages,
  findMatches,
  isClosed,
  lastMessages,
  leadOf,
  matchLine,
  mentionsIn,
  mergePages,
  pendingMessage,
  placeholderFor,
  queueNote,
  queuedCount,
  queuedIds,
  sendKind,
  stillPending,
  stopLabel,
  directWith,
  mentionable,
  muteOfferFor,
  onBehalfOf,
  threadKindNote,
  timeLabel,
  timeline,
  titleOf,
  whoLine,
  workingAgents,
  presenceLine,
  withoutAnswered,
  faceDoor,
  peopleIn,
  decisionOf,
} from "./model.ts";
import type { Message, Pending, SendKind, Thread } from "./model.ts";
import { LoadFailed, failureOf, retryLoads } from "../../../../../../ui/src/States/Loads.tsx";
import { refusalIsPending } from "../../../shell/session/just-made.ts";
import { copyLinkText, itemLink, messageLink } from "../../../share/rows.ts";
import { createMenuApi } from "../menus/actions.ts";
import { chatMenu } from "../menus/chat.ts";
import { TextAsk } from "../menus/TextAsk.tsx";
import { chatHeaderEntries, isArchivedIn } from "./chat-header-menu.ts";
import { useZones } from "../../../../../../ui/src/Time/index.tsx";
import { OpeningGuard, PendingOpening } from "../landing/PendingChat.tsx";
import { pendingFor, releasePending } from "../landing/pending.ts";
import { offsetMinAt, zoneName } from "../../../../../../lib/zones.ts";

type ThreadOut = CapMap["threads.get"]["out"];
type MessagesOut = CapMap["chat.messages.list"]["out"];
type HelpersOut = CapMap["chat.helpers.list"]["out"];
type ThreadsOut = CapMap["threads.list"]["out"];

export const CONVERSATION_SCREEN = "chats.conversation";
/** The threads hanging off a chat, read once per chat and live: the line under each message that has one. */
export const REPLIES_SCREEN = "chats.right-pane";

const NO_REPLIES: Map<string, ReplySummary> = new Map();
const NOT_READ: LiveQuery<never> = { subscribe: () => () => undefined, getSnapshot: () => ({ status: "loading" }) };
/** The reply threads of this chat by message. A host whose kept copy cannot read them (a test double) draws no lines. */
function useReplies(threadId: string): Map<string, ReplySummary> {
  const { screens } = useConversationData();
  const q = useMemo(() => {
    try {
      return screens.query(REPLIES_SCREEN, "threads", { threadId }) as LiveQuery<ThreadsOut>;
    } catch {
      return NOT_READ;
    }
  }, [screens, threadId]);
  const snap = useSyncExternalStore(q.subscribe, q.getSnapshot, q.getSnapshot);
  return useMemo(
    () => (snap.status === "ready" ? replySummaries(snap.data.threads, { empty: true }) : NO_REPLIES),
    [snap],
  );
}

/** `compact` is for a conversation inside another screen (the onboarding Assistant): just the messages and the composer, no title bar with members, search and side-panel buttons. */
const CompactContext = createContext(false);
/** A press in the composer (or its menus) or on the notice does not close the card: the person is about to type, or press Undo. */
function insideComposer(target: unknown): boolean {
  const t = target as { closest?: (q: string) => unknown } | null;
  return (
    t?.closest?.(
      '[data-testid="composer"],[data-testid="composer-panel"],[data-testid="notice-slot"],[role="menu"],[data-testid="notice-popover"]',
    ) != null
  );
}

const NO_IDS: readonly string[] = [];
/** The mute lines a teammate has been shown, by message (lane l-agentdm): kept on this device so the line does not come back once seen. */
const MUTE_SEEN = "vyre.agentdm.mute-seen.v1";
function readMuteSeen(): ReadonlySet<string> {
  try {
    return new Set(JSON.parse(globalThis.localStorage?.getItem(MUTE_SEEN) ?? "[]") as string[]);
  } catch {
    return new Set();
  }
}
function rememberMuteSeen(id: string): void {
  try {
    const now = [...readMuteSeen()];
    if (now.includes(id)) return;
    globalThis.localStorage?.setItem(MUTE_SEEN, JSON.stringify([...now, id].slice(-200)));
  } catch {
    /* no storage here: the line shows again next time */
  }
}

/** The newest rows are always drawn in full (the chat follows the end and streams there); older ones may be skipped while off screen. */
const OFFSCREEN_KEEP = 24;

export function Conversation({ data, compact = false }: { data?: ConversationData; compact?: boolean }): ReactElement {
  const ctx = useOptionalConversationData();
  const value = data ?? ctx;
  if (!value) return <ConversationLoading />;
  return (
    <ConversationDataProvider value={value}>
      <CompactContext.Provider value={compact}>
        <ChatMemoryProvider
          memory={value.memory ? { ...value.memory, time: (at: number) => timeLabel(at, value.clock()) } : value.memory}
          threadId={value.threadId}
        >
          <ConversationView />
        </ChatMemoryProvider>
      </CompactContext.Provider>
    </ConversationDataProvider>
  );
}

/** How much of the header's faces fit: all of them, the lead agent's face alone, or only the name and the buttons. The title keeps its room first. */
export function headerTier(width: number): "full" | "lead" | "bare" {
  return width <= 0 || width >= 720 ? "full" : width >= 420 ? "lead" : "bare";
}

/** The frame before data: a header bar, messages the size of real ones and a composer box, so nothing moves when the thread arrives. A chat this window has just started opens on the person's own first message. */
export function ConversationLoading({ threadId, early }: { threadId?: string; early?: EarlyDraft } = {}): ReactElement {
  if (threadId !== undefined && pendingFor(threadId) !== undefined) return <PendingOpening threadId={threadId} />;
  return (
    <View testID="conversation-loading" accessibilityLabel="Loading" style={st.root}>
      <View style={st.head} />
      <View style={st.feedBox}>
        <Quiet />
      </View>
      {early?.me ? <EarlyComposer draft={early} style={st.composerBox} /> : null}
    </View>
  );
}

/** The channel menu's "Connect an Outside Agent": only on a channel, and only where the shell has the sheet for it (P-L9b_23). */
export function connectEntries(
  thread: Pick<Thread, "kind" | "channelId" | "threadId">,
  nav: ConversationNav,
): MenuEntry[] {
  const open = nav.openConnectOutsideAgent;
  return thread.kind === "channel" && open
    ? [{ label: "Connect an Outside Agent", onSelect: () => open(thread.channelId ?? thread.threadId) }]
    : [];
}

const NO_TURNS: readonly never[] = [];
const noSub = (): (() => void) => () => undefined;

/** Replies being written in this chat, re-read whenever one starts, grows a state, or is saved. */
function useLiveTurns(data: ConversationData): readonly import("../../../shell/session/turn-streams.ts").LiveTurn[] {
  const live = data.live;
  const read = (): readonly import("../../../shell/session/turn-streams.ts").LiveTurn[] =>
    live ? live.turnsOf(data.threadId) : NO_TURNS;
  return useSyncExternalStore(live ? live.subscribe : noSub, read, read);
}

/** The lead of this chat runs outside Vyre and has gone quiet: said plainly above the composer, because a message here will wait. Only its owner can read it, and only its owner can ask it. */
/** The composer's top edge: a menu opened low in the chat opens upward from the pointer instead of over the composer. Infinity where the composer is not drawn. */
function composerTop(): number {
  const doc = (
    globalThis as { document?: { querySelector(s: string): { getBoundingClientRect(): { top: number } } | null } }
  ).document;
  const top = doc?.querySelector('[data-testid="composer"]')?.getBoundingClientRect().top;
  return typeof top === "number" && top > 0 ? top : Number.POSITIVE_INFINITY;
}

/** The people (ids) typing in this chat now, from the live link; empty where nothing is live. */
function useTypingIds(data: ConversationData): readonly string[] {
  const live = data.typingLive;
  const [, tick] = useState(0);
  useEffect(() => (live ? live.subscribe(() => tick((n) => n + 1)) : undefined), [live]);
  return live ? live.who(data.threadId) : NONE_TYPING;
}
const NONE_TYPING: readonly string[] = [];

export function useOutsideOffline(
  data: Pick<ConversationData, "call">,
  agentId: string | null,
  messages: number,
): string | null {
  const [line, setLine] = useState<string | null>(null);
  useEffect(() => {
    if (agentId === null) {
      setLine(null);
      return undefined;
    }
    let live = true;
    const read = (): void => {
      void data.call("agents.get", { agentId }).then(
        (o) => {
          const a = (o as { agent?: { name?: string; runtime?: string; status?: string } }).agent;
          if (live)
            setLine(a?.runtime === "outside" && a.status === "asleep" ? offlineLine(a.name ?? "This agent") : null);
        },
        () => {
          if (live) setLine(null);
        },
      );
    };
    read();
    const t = setInterval(read, OUTSIDE_POLL_MS);
    (t as { unref?: () => void }).unref?.();
    return () => {
      live = false;
      clearInterval(t);
    };
  }, [data, agentId, messages]);
  return line;
}
const OUTSIDE_POLL_MS = 30_000;

/** Before sending, not after a failed reply: no AI account that could pay for my next message to this agent here is said above the composer, with the fix beside it (ai-ready.ts). A colleague also reads who can add one for everyone, and asks them with one press. */
export function NoAiLine({
  data,
  threadId,
  agentId,
}: {
  data: Pick<ConversationData, "call" | "nav" | "changes" | "me">;
  threadId: string;
  agentId: string;
}): ReactElement | null {
  const [ai, setAi] = useState<AiReady>({ ready: true, admin: false });
  const openConnect = useOpenConnect();
  useEffect(() => {
    let live = true;
    void aiReady(data.call, threadId, agentId).then((r) => {
      if (live) setAi(r);
    });
    return () => {
      live = false;
    };
  }, [data.call, threadId, agentId]);
  // an account added somewhere else (the Vault, a sign-in on the card) takes this line away without a reload: the Space's own change stream asks again, and it stops asking once there is one
  useFollow(
    data.changes,
    () =>
      aiReady(data.call, threadId, agentId).then((r) => {
        setAi(r);
      }),
    !ai.ready,
  );
  const colleague = !ai.ready && !ai.admin;
  const [help, setHelp] = useState<AiHelp | null>(null);
  const [failed, setFailed] = useState(false);
  const sending = useRef(false);
  useEffect(() => {
    if (!colleague) return undefined;
    let live = true;
    void aiHelp(data.call, data.me.id).then((h) => {
      if (live) setHelp(h);
    });
    return () => {
      live = false;
    };
  }, [colleague, data.call, data.me.id]);
  const ask = (): void => {
    if (sending.current) return;
    sending.current = true;
    setFailed(false);
    void askForAi(data.call)
      .then(
        () => setHelp((h) => (h ? { ...h, asked: true } : h)),
        () => setFailed(true),
      )
      .finally(() => {
        sending.current = false;
      });
  };
  if (ai.ready) return null;
  const connect = (): void => {
    if (openConnect) void openConnect({ kind: "ai" });
    else data.nav.openAiSetup?.();
  };
  return (
    <View testID="no-ai-line" accessibilityLiveRegion="polite" style={st.lineBox}>
      <Text style={st.lineText}>{NO_AI_LINE}</Text>
      <TextButton link label={CONNECT_YOURS} testID="no-ai-connect" onPress={connect} />
      {ai.admin && data.nav.openSpaceAiKey ? (
        <>
          <Text style={st.lineText}>or</Text>
          <TextButton link label={SET_SPACE_KEY} testID="no-ai-space-key" onPress={() => data.nav.openSpaceAiKey?.()} />
        </>
      ) : null}
      {colleague && help ? (
        help.asked ? (
          <Text testID="no-ai-asked" style={st.lineText}>
            {askedLine(help)}
          </Text>
        ) : (
          <>
            <Text style={st.lineText}>{whoCanAddLine(help)}</Text>
            <TextButton link label={askLabel(help)} testID="no-ai-ask" onPress={ask} />
            {failed ? <Text style={st.lineText}>{ASK_FAILED}</Text> : null}
          </>
        )
      ) : null}
    </View>
  );
}

function ConversationView(): ReactElement {
  const frame = useFrameStore();
  const inFrame = frame !== null;
  const data = useConversationData();
  const zones = useZones();
  const compact = useContext(CompactContext);
  const liveTurns = useLiveTurns(data);
  const online = useOnline();
  // A chat opened mid-turn, on any device, or after a reconnect, shows the running turn at once: ask what it has written so far, then the live pieces carry on from there.
  useEffect(() => {
    const live = data.live;
    if (!live || !online) return;
    let gone = false;
    const fetchNow = (): void => {
      void data.call("engine.live_turns", { threadId: data.threadId }).then(
        (r) => {
          if (!gone)
            live.seed(
              data.threadId,
              (r as { turns?: { turnId: string; agentId: string; text: string }[] }).turns ?? [],
            );
        },
        () => undefined,
      );
    };
    fetchNow();
    const off = live.onGap((th) => {
      if (th === data.threadId) fetchNow();
    });
    return () => {
      gone = true;
      off();
    };
  }, [data, data.threadId, online]);
  const menu = useMenu();
  const add = useAddSheet(
    {
      call: data.call,
      me: data.me,
      nameOf: data.nameOf,
      newKey: data.newKey,
      toast: data.toast,
      ...(data.mayChat === false ? { mayChat: false } : {}),
    },
    { copy: data.copy },
  );
  // the header "..." carries the chat's own items; what is starred and muted is read when the chat opens and follows what the person does here
  const menuApi = useMemo(() => createMenuApi(data), [data]);
  const [hdr, setHdr] = useState({ starred: false, muted: false, archived: false });
  const [renamingChat, setRenamingChat] = useState(false);
  // the chapter the chat is in now, drawn in grey after the title (G1); the chapter layer reports it
  const [chapterNow, setChapterNow] = useState("");
  const [talkAt, setTalkAt] = useState(0);
  const [deleting, setDeleting] = useState<string | null>(null);
  const moreAt = useRef<{ x: number; y: number }>({ x: 8, y: 48 });
  useEffect(() => {
    let live = true;
    void Promise.all([
      menuApi.stars(),
      menuApi.mutes(),
      Promise.resolve(data.call("chat.recent", {})).catch(() => null),
    ]).then(
      ([stars, mutes, recent]) => {
        if (live)
          setHdr({
            starred: stars.has(`thread:${data.threadId}`),
            muted: mutes.has(`thread:${data.threadId}`),
            archived: isArchivedIn(recent as { archived?: { threadId: string }[] } | null, data.threadId),
          });
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [menuApi, data.threadId]);
  const memoryEntries = useMemoryEntries();
  const threadQ = useScreenQuery<ThreadOut>(CONVERSATION_SCREEN, "thread", { threadId: data.threadId });
  const messagesQ = useScreenQuery<MessagesOut>(CONVERSATION_SCREEN, "messages", { threadId: data.threadId });
  const repliesSwitch = useReplySwitch(
    data,
    data.threadId,
    threadQ.status === "ready" ? repliesOf(threadQ.data.thread) : undefined,
  );
  // the row leaves the field out when it is off
  const pickSwitch = usePickSwitch(data, data.threadId, threadQ.status === "ready" ? threadQ.data.thread.pickWhoAnswers === true : undefined);
  const helpersQ = useScreenQuery<HelpersOut>(CONVERSATION_SCREEN, "helpers", { threadId: data.threadId });
  const [shown, setShown] = useState(WINDOW);
  const delegates = useRef(newDelegates());
  const [older, setOlder] = useState<Message[]>([]);
  const [olderMore, setOlderMore] = useState<boolean | null>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  const [pending, setPending] = useState<Pending[]>([]);
  // the question island: put-away questions (this session) and the one the person stepped to
  const [putAway, setPutAway] = useState<ReadonlySet<string>>(() => new Set());
  const [islandAt, setIslandAt] = useState<string | null>(null);
  /** The notice this chat last raised in the title bar's slot, so the next one replaces it and Escape can close it. */
  const [saidId, setSaidId] = useState<string | null>(null);
  // text asked for by a pane or a page ("Ask about this file"): taken when this conversation opens and whenever it is asked again, after what the person had typed
  const [seed, setSeed] = useState<{ value: string; n: number }>(() => ({
    value: data.fill?.take() ?? draftOf(data.threadId, scopeOf(data.me?.id)),
    n: 0,
  }));
  const [typed, setTyped] = useState(seed.value);
  const typedRef = useRef(seed.value);
  // one message to a helper in flight per box: a second Enter while the first is still being taken sends nothing more
  const steerBusy = useRef(false);
  // the unsent line is kept on this device, per chat; a send or an empty line clears it (the sidebar draws a pencil from it)
  useEffect(() => {
    setDraft(data.threadId, typed, scopeOf(data.me?.id));
  }, [data.threadId, data.me?.id, typed]);
  const emptyRef = useRef(false);
  const [atEnd, setAtEnd] = useState(true);
  const [jump, setJump] = useState(0);
  const [sentOnPage, setSentOnPage] = useState(0);
  const typingIds = useTypingIds(data);
  // a row that arrives while the chat is open comes in with one quiet motion (the prototype's); rows already there when the chat opened, and every row under reduced motion, do not move
  const readyAt = useRef(0);
  const arrivedRows = useRef(new Map<string, boolean>());
  if (readyAt.current === 0 && messagesQ.status === "ready") readyAt.current = Date.now();
  const newRow = (key: string): boolean => {
    const m = arrivedRows.current;
    if (!m.has(key)) m.set(key, readyAt.current !== 0 && Date.now() - readyAt.current > 1500);
    return m.get(key) === true;
  };
  useEffect(() => {
    if (Platform.OS === "web")
      injectCss(
        (globalThis as { document?: Parameters<typeof injectCss>[0] }).document,
        "vyre-chat-arrive",
        '@keyframes vy-arrive{from{opacity:0;transform:translateY(6px)}to{opacity:1;transform:none}}[data-arrive="1"]{animation:vy-arrive 220ms ease-out}@media (prefers-reduced-motion:reduce){[data-arrive="1"]{animation:none}}',
      );
  }, []);
  const [finding, setFinding] = useState(false);
  const [query, setQuery] = useState("");
  const [matchAt, setMatchAt] = useState(0);
  const [asides, setAsides] = useState<AsideItem[]>([]);
  const asidesRef = useRef<AsideItem[]>([]);
  asidesRef.current = asides;
  const [focusId, setFocusId] = useState<string | null>(data.focus ?? null);
  /** Messages read around a marked one that is older than the page holds: shown instead of the newest, until "Jump to latest". */
  const [around, setAround] = useState<Message[] | null>(null);
  // asked for again (the box at the top of a thread, pressed twice), the same message is marked again
  useEffect(() => {
    setFocusId(data.focus ?? null);
  }, [data.focus]);
  const askedN = useRef(data.focusN);
  useEffect(() => {
    if (data.focusN === askedN.current) return undefined;
    askedN.current = data.focusN;
    setFocusId(null);
    const t = setTimeout(() => setFocusId(data.focus ?? null), 0);
    return () => clearTimeout(t);
  }, [data.focusN, data.focus]);
  const replies = useReplies(data.threadId);
  const accounts = useAccounts(data, useConnectVersion());
  const [modeOver, setModeOver] = useState<ChatMode | null>(null);
  const [picker, setPicker] = useState<{ id: string; x: number; y: number } | null>(null);
  const [renaming, setRenaming] = useState(false);
  const width = useWindowDimensions().width;
  const [gutter, setGutter] = useState(() => gutterFits(width));
  const mobileBack = useMobileBack();

  /** What Cmd/Ctrl+. does: stop whoever is working here (set where the working list is known). */
  const stopKey = useRef<() => void>(() => undefined);
  /* Cmd/Ctrl+F opens find in chat, as in the prototype; Escape closes it. */
  useEffect(() => {
    if (Platform.OS !== "web") return undefined;
    const g = globalThis as unknown as {
      addEventListener?: (
        t: string,
        f: (e: { key: string; metaKey?: boolean; ctrlKey?: boolean; preventDefault: () => void }) => void,
      ) => void;
      removeEventListener?: (t: string, f: unknown) => void;
    };
    const onKey = (e: { key: string; metaKey?: boolean; ctrlKey?: boolean; preventDefault: () => void }): void => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "f") {
        e.preventDefault();
        setFinding(true);
      } else if ((e.metaKey || e.ctrlKey) && e.key === "\\" && !(e as { shiftKey?: boolean }).shiftKey) {
        // Cmd-\\ hides or shows the pane beside the chat (the design's key)
        e.preventDefault();
        data.nav.togglePane();
      } else if ((e.metaKey || e.ctrlKey) && e.key === ".") {
        // Cmd-. stops what is working in this chat (the design's key)
        e.preventDefault();
        stopKey.current();
      }
    };
    g.addEventListener?.("keydown", onKey);
    return () => g.removeEventListener?.("keydown", onKey);
  }, []);

  /** Words into the composer: after what is typed, or alone when nothing is (a plan's "Change it", a fill from outside). */
  const fillComposer = (t: string): void => {
    const value = typedRef.current.trim() === "" ? t : `${typedRef.current}\n${t}`;
    typedRef.current = value;
    setTyped(value);
    setSeed((x) => ({ value, n: x.n + 1 }));
  };
  const fillRef = useRef(fillComposer);
  fillRef.current = fillComposer;
  useEffect(
    () =>
      data.fill?.subscribe(() => {
        const t = data.fill?.take();
        if (t) fillRef.current(t);
      }),
    [data.fill],
  );

  /** One quiet line in the title bar's notice slot (it clears itself after 6 seconds), with one action where there is one (Undo, Retry). A new line replaces the last. Nothing stays above the composer. */
  /** The Command card (/usage, /permissions): one at a time, never stored, closed by Escape, its close control, a press outside or the next send. */
  const [card, setCard] = useState<{ n: number; spec: Exclude<CardSpec, { kind: "aside" }> } | null>(null);
  // Rewind: the "Go back to" card (opened from the message bar, its menu or /rewind), and the rewinds in force, whose messages are folded away
  const [rewindCard, setRewindCard] = useState<{ n: number; messageId?: string } | null>(null);
  const [rewinds, setRewinds] = useState<ActiveRewind[]>([]);
  const [rewindStamp, setRewindStamp] = useState(0);
  const cardN = useRef(1);
  /** Close the /btw card the way every command card closes: it leaves, and its side thread is cleaned up. */
  const closeAsides = useCallback(() => {
    const open = asidesRef.current;
    if (open.length === 0) return;
    asidesRef.current = [];
    setAsides([]);
    for (const a of open) void act.dismissAside(data, a.id);
  }, [data]); // eslint-disable-line react-hooks/exhaustive-deps
  // a command card belongs to the chat it was asked in: leaving the chat closes it (and cleans up the side question), with the data of the chat that is being left
  useEffect(
    () => () => {
      setCard(null);
      closeAsides();
    },
    [data.threadId], // eslint-disable-line react-hooks/exhaustive-deps
  );
  // a press anywhere but the composer, the card or the notice closes the /btw card, as it does a command card
  const asideOpen = asides.length > 0;
  useEffect(() => {
    if (!asideOpen) return undefined;
    const d = (
      globalThis as {
        document?: {
          addEventListener?: (t: string, f: (e: { target?: unknown }) => void, c?: boolean) => void;
          removeEventListener?: (t: string, f: (e: { target?: unknown }) => void, c?: boolean) => void;
        };
      }
    ).document;
    const hear = (e: { target?: unknown }): void => {
      const t = e.target as { closest?: (q: string) => unknown } | null;
      if (t?.closest?.('[data-testid="asides"]') != null) return;
      if (!insideComposer(e.target)) closeAsides();
    };
    d?.addEventListener?.("pointerdown", hear, true);
    return () => d?.removeEventListener?.("pointerdown", hear, true);
  }, [asideOpen, closeAsides]);
  /** /model: raised to open the composer's own model menu. */
  const [panelAt, setPanelAt] = useState(0);
  const saidRef = useRef<string | null>(null);
  const speak = useCallback((text: string, action?: { label: string; run: () => void }) => {
    if (saidRef.current !== null) notices.resolve(saidRef.current);
    // Undo and Retry fire once: a second press before the line has gone is ignored
    let fired = false;
    const once = action
      ? {
          label: action.label,
          run: () => {
            if (fired) return;
            fired = true;
            action.run();
          },
        }
      : undefined;
    const id = notices.pass(text, once, { ms: ACTION_NOTICE_MS });
    saidRef.current = id;
    setSaidId(id);
  }, []);
  const say = useCallback((text: string) => speak(text), [speak]);
  const unsay = useCallback(() => {
    if (saidRef.current === null) return;
    notices.resolve(saidRef.current);
    saidRef.current = null;
    setSaidId(null);
  }, []);
  const saidLive = useNoticeLive(saidId);
  useEscapeLayer(saidLive, unsay, { quiet: true });
  useEffect(() => unsay, [unsay]);
  /** A rejected write: say what did not happen and that it can be tried again. The page keeps what it showed. */
  const fail =
    (what: string) =>
    (e?: unknown): void =>
      say(isDecided(e) ? DECIDED_LINE : `${what} Try again.`);

  /* ---------- "Maya is not in this chat." under my own message (owner, 12 Nov): who may add, what the sender put away, what an Add said ---------- */
  const dismissKey = `vyre.notInChat.dismissed:${data.threadId}`;
  const [notHereGone, setNotHereGone] = useState<ReadonlySet<string>>(() => readDismissed(dismissKey));
  const [notHereError, setNotHereError] = useState<Readonly<Record<string, string>>>({});
  const [notHereBusy, setNotHereBusy] = useState<string | null>(null);
  // the channel this chat belongs to: a channel itself, or the channel a reply thread hangs under (its own row carries no channelId), with that channel's people
  const [channelOfThread, setChannelOfThread] = useState<{
    threadId: string;
    channelId: string;
    members: ReadonlySet<string>;
  } | null>(null);
  const hereT = threadQ.status === "ready" ? threadQ.data.thread : null;
  useEffect(() => {
    if (!hereT || hereT.kind !== "thread" || !hereT.parentThreadId) {
      setChannelOfThread(null);
      return undefined;
    }
    let alive = true;
    void Promise.resolve(data.call("threads.get", { threadId: hereT.parentThreadId })).then(
      (o) => {
        const p = (
          o as {
            thread?: { threadId: string; kind: string; channelId?: string; members?: Array<{ id: string }> };
          } | null
        )?.thread;
        if (alive)
          setChannelOfThread(
            p && p.kind === "channel"
              ? {
                  threadId: hereT.threadId,
                  channelId: p.channelId ?? p.threadId,
                  members: new Set((p.members ?? []).map((x) => x.id)),
                }
              : null,
          );
      },
      () => {
        if (alive) setChannelOfThread(null);
      },
    );
    return () => {
      alive = false;
    };
  }, [hereT?.threadId, hereT?.parentThreadId]); // eslint-disable-line react-hooks/exhaustive-deps
  const underChannel = channelOfThread && hereT && channelOfThread.threadId === hereT.threadId ? channelOfThread : null;
  const channelHere =
    hereT && hereT.kind === "channel"
      ? (hereT.channelId ?? hereT.threadId)
      : underChannel
        ? underChannel.channelId
        : null;
  const [mayManageChannel, setMayManageChannel] = useState<boolean>(false);
  useEffect(() => {
    if (channelHere === null) return undefined;
    let alive = true;
    // a channel's people are added by those who manage it (channels.members.add asks for manage): the same check the Add people sheet makes
    void Promise.resolve(
      data.call("access.check", {
        principal: { kind: "person", id: data.me.id },
        action: { level: "manage" },
        resource: { type: "channel", id: channelHere },
      }),
    ).then(
      (o) => {
        if (alive) setMayManageChannel((o as { decision?: { effect?: string } } | null)?.decision?.effect === "allow");
      },
      () => {
        if (alive) setMayManageChannel(false);
      },
    );
    return () => {
      alive = false;
    };
  }, [channelHere]); // eslint-disable-line react-hooks/exhaustive-deps

  /* ---------- sending: the message is on the page before chat.post answers ---------- */
  const run = useCallback(
    (p: Pending) => {
      // the first message sent from this device names the chat on this device (the server never puts message text in a title)
      emptyRef.current = false;
      void act
        .sendPending(data, p, (ids) =>
          setPending((cur) => collect(cur, (x) => (x.key === p.key ? { ...x, files: withUploaded(x.files, ids) } : x))),
        )
        .then(
          (r) =>
            setPending((cur) =>
              collect(cur, (x) => (x.key === p.key ? { ...x, messageId: r.messageId, state: "sending" as const } : x)),
            ),
          (e) => {
            setPending((cur) => afterFailure(cur, p.key, e)); // "Not sent" with Retry and Discard is under the message itself; the composer line only adds why, when a file was the reason (owner walk, 12 Nov: said twice)
            if (!keyAlreadyUsed(e) && p.files && p.files.length > 0 && e instanceof Error && e.message.length < 120)
              say(`Not sent: ${e.message}.`);
          },
        );
    },
    [data, say],
  );

  const leadNow = threadQ.status === "loading" ? undefined : leadOf(threadQ.data.thread);
  // the lead's context, read again whenever the message count changes (a turn ended or a message went out)
  const leadUsage = useUsage(
    data,
    leadNow?.agentId ?? null,
    leadNow?.accountRef ?? null,
    messagesQ.status === "loading" ? 0 : messagesQ.data.messages.length,
  );
  const leadPickOff = usePickUnavailable(data, leadNow?.model, leadNow?.accountRef ?? null);
  const outsideOffline = useOutsideOffline(
    data,
    leadNow?.agentId ?? null,
    messagesQ.status === "loading" ? 0 : messagesQ.data.messages.length,
  );
  const place = useRunsOn({
    call: data.call,
    threadId: data.threadId,
    agentId: leadNow?.agentId,
    spaceName: data.spaceName ?? "The Space",
    say,
  });
  const serverMode = threadQ.status === "loading" ? null : modeOf(threadQ.data.thread);
  // what the server says wins once it changes (a /plan, another device); a local choice holds until then
  useEffect(() => {
    setModeOver(null);
  }, [serverMode]);
  // the mute line under an agent's message for its person shows until the teammate has seen it: what this chat already showed before this open stays hidden (lane l-agentdm)
  const muteSeen = useRef<ReadonlySet<string>>(readMuteSeen());
  const [mutedHere, setMutedHere] = useState<ReadonlySet<string>>(new Set());
  const failed = failureOf(threadQ, messagesQ);
  // an artifact an agent publishes in a turn this person asked opens in a tab while this chat is open: say it is open, and open the cards marked for this person (lane l-engine21)
  useChatViewing(data.call, data.threadId);
  useOpenPublished(messagesQ.status === "loading" ? undefined : messagesQ.data.messages, data.me.id, (artifactId) =>
    data.nav.openBeside("artifact", artifactId),
  );
  // the chat's budget of agent turns: the Space's Policies setting, else 8 (owner ruling, 3 Nov)
  const [hopLimit, setHopLimit] = useState(DEFAULT_AGENT_HOPS);
  useEffect(() => {
    let live = true;
    data.call("settings.get", { key: "engine.agent_hops" }).then(
      (out) => {
        if (live) setHopLimit(limitOf((out as { row?: { value?: unknown } } | null)?.row?.value));
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [data.threadId]); // eslint-disable-line react-hooks/exhaustive-deps
  // "Also post to the chat", for a thread: on for the next message only
  const [alsoOn, setAlso] = useState(false);
  const also = useRef(false);
  also.current = alsoOn;
  // the crew of this chat: read again when the chat gets a new message (a helper started or reported)
  const crew = useCrew();
  // every helper of this chat, by the state it is in: a message that starts with its first name goes to it alone while it works (chat.helper.steer); a name two ways (a helper and a person or agent, or two helpers) goes nowhere
  // until the person picks one in the @ list; a helper that has finished is not messaged and the words are not posted to the chat as if they were for someone else
  const atNodes = (crew?.status?.members ?? [])
    .filter((m) => m.kind === "helper" || m.kind === "teammate")
    .map((m) => ({
      id: m.id,
      name: m.name ?? m.title,
      title: m.title,
      kind: "helper" as const,
      status: (m.state === "working" || m.state === "needs_you"
        ? "running"
        : m.state === "done"
          ? "succeeded"
          : m.state === "failed"
            ? "failed"
            : "stopped") as "running" | "succeeded" | "failed" | "stopped",
    }));
  const atHelpers = atNodes.filter((h) => h.status === "running");
  const otherFirsts = data.directory
    .filter((c) => c.kind === "person" || c.kind === "agent")
    .map((c) => c.name.split(" ")[0] ?? c.name);
  // a long session: where the person last read to, and when the chat opened (what folds into "While you were away")
  const [readTo, setReadTo] = useState<number | null>(null);
  const openedAt = useRef(Date.now());
  const messageCount = messagesQ.status === "loading" ? 0 : messagesQ.data.messages.length;
  useEffect(() => {
    crew?.refresh();
  }, [messageCount]); // eslint-disable-line react-hooks/exhaustive-deps
  // the agents.list rows the Ask-an-agent picker labels its agents from, read when it first opens
  const agentMeta = useRef<readonly AgentMeta[] | null>(null);
  // which open questions have their own card on screen: the island docks the ones that do not (a hook, so before the early returns)
  const cardsInView = useCardsInView(
    messagesQ.status === "loading"
      ? NO_IDS
      : openQuestions(mergePages(around ?? messagesQ.data.messages, older)).map((x) => x.id),
  );
  // an owner or admin (with a Console to open) is offered "Set a Space AI key" on a reply that had no account; anyone else is told to ask an admin
  const [spaceKeyAdmin, setSpaceKeyAdmin] = useState(false);
  useEffect(() => {
    if (!data.nav.openSpaceAiKey) return undefined;
    let live = true;
    void new Promise<unknown>((r) => r(data.call("providers.space_key.get", {}))).then(
      (k) => {
        if (live) setSpaceKeyAdmin((k as { mayManage?: boolean } | null)?.mayManage === true);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [data.call, data.nav.openSpaceAiKey]);
  // a chat this person started a moment ago is not readable yet: that is not a refusal, so the loading mark stays and the read is asked again
  const notYet = failed !== undefined && refusalIsPending(failed, data.threadId);
  useEffect(() => {
    if (!notYet) return undefined;
    const t = setInterval(retryLoads, 1500);
    return () => clearInterval(t);
  }, [notYet]);
  // the first message this window sent is on screen from the thread's own messages now: the held copy has done its job
  const [stillQueued, setStillQueued] = useState<string[] | null>(null); // the sends the engine still holds: the note sits under the last of them
  const loaded = threadQ.status !== "loading" && messagesQ.status !== "loading";
  useEffect(() => {
    if (loaded) releasePending(data.threadId);
  }, [loaded, data.threadId]);
  if (failed && !notYet)
    return (
      <OpeningGuard threadId={data.threadId}>
        <LoadFailed what="this chat" failure={failed} testID="conversation-failed" />
      </OpeningGuard>
    );
  if (threadQ.status === "loading" || messagesQ.status === "loading")
    return <ConversationLoading threadId={data.threadId} early={{ key: data.threadId, me: data.me?.id }} />;
  const thread: Thread = threadQ.data.thread;
  const live = messagesQ.data.messages;
  const all = mergePages(around ?? live, older).filter((m) => !isSigninAnswerLine(m) && !isCardAnswer(m));
  const rewindLines = all.filter((m) => m.kind === "system" && /^(Went back|Came back)/.test(m.body)).length;
  const goesBack = thread.kind === "chat" && thread.agents.length > 0;
  const openQs = openQuestions(all);
  emptyRef.current = all.length === 0;
  const liveView = around === null;
  // a failure a later reply has answered is over: its card leaves, and the reply stands on its own time
  const win = lastMessages(withoutAnswered(all), shown);
  const ghosts = liveView ? ghostMessages(liveTurns, win.rows, thread.threadId) : [];
  const writing = new Set(
    collect(
      [...win.rows, ...ghosts].filter((m) => {
        const s = data.streamOf(m.messageId);
        return s !== undefined && !s.getSnapshot().done;
      }),
      (m) => m.messageId,
    ),
  );
  // a reply being written has no saved message yet: its row is the live turn (a ghost), and it counts as work from the moment the turn starts
  const working = workingAgents([...win.rows, ...ghosts], writing);
  const isWorking = working.length > 0;
  stopKey.current = (): void => {
    if (working.length === 0) return;
    void (working.length > 1 ? act.stopAll(data) : act.stopAgent(data, working[0])).catch(fail("Could not stop it."));
  };
  const nameOf = data.nameOf;
  const lead = leadOf(thread);
  const hasEarlier = win.hiddenLocal > 0 || (olderMore ?? messagesQ.data.hasMore);

  // Ask an agent about one message (owner ruling, 3 Nov): the channel's agents, your own first, a private agent as "<Person> (Agent)". The ask is the presser's own short reply to that
  // message naming the agent, so the turn runs on the presser's account and chat.post's audience checks apply.
  const askAbout = (messageId: string, agentId: string): void => {
    const label =
      pickerAgents(thread, agentMeta.current ?? [], data.me.id, nameOf).find((a) => a.id === agentId)?.label ??
      nameOf(agentId);
    void data
      .call(
        "chat.post",
        askPost(thread.threadId, messageId, { id: agentId, name: nameOf(agentId) }, data.me.id, data.newKey()),
      )
      .then(() => say(`Asked ${label}`), fail(`Could not ask ${label}.`));
  };
  // a project nobody leads: the person picks who leads it, and that agent answers the message they were on
  const pickLead = (messageId: string, agentId: string): void => {
    const projectId = thread.projectId as string;
    void data
      .call("projects.members.set", { projectId, principal: agentId, role: "lead", idempotencyKey: data.newKey() })
      .then(
        () => askAbout(messageId, agentId),
        fail(`Could not make ${nameOf(agentId)} the lead. Ask whoever manages this project.`),
      );
  };
  const openAskPicker = (messageId: string, x: number, y: number, forLead = false): void => {
    const show = (): void => {
      // for a lead, any agent the person may see is offered, not only those already in the chat
      const from = forLead
        ? { agents: (agentMeta.current ?? []).map((a) => ({ agentId: a.agentId, mode: "listen" as const })) }
        : thread;
      const agents = pickerAgents(from, agentMeta.current ?? [], data.me.id, nameOf);
      // a mention-style picker, not a context menu: Report a problem belongs on message menus
      menu.show(
        agents.map((a) => ({
          label: a.label,
          leading: <Avatar name={a.label} seedId={a.id} kind="agent" size={16} />,
          onSelect: () => (forLead ? pickLead(messageId, a.id) : askAbout(messageId, a.id)),
        })),
        x,
        y,
        "other",
        { label: "Ask an agent" },
      );
    };
    if (agentMeta.current !== null) {
      show();
      return;
    }
    void data.call("agents.list", {}).then(
      (out) => {
        agentMeta.current = (out as { agents?: AgentMeta[] } | null)?.agents ?? [];
        show();
      },
      () => {
        agentMeta.current = [];
        show();
      },
    );
  };

  /** Where a command's result goes, by its kind (command-result.ts). */
  const showResult = (r: CommandResult): void => {
    if (r.kind === "notice") {
      const { undo: back, failed } = r;
      const again = back ?? failed?.retry;
      speak(
        r.text,
        again
          ? {
              label: back ? "Undo" : "Retry",
              run: () => {
                unsay();
                void Promise.resolve(again()).catch(fail(back ? "Could not undo that." : "Could not do that."));
              },
            }
          : undefined,
      );
    } else if (r.kind === "card") {
      closeAsides();
      if (r.card.kind === "aside") {
        setCard(null);
        const question = r.card.question;
        void act
          .startAside(data, thread.threadId, question, data.newKey())
          .then((a) => setAsides((cur) => [...cur, { id: a.asideThreadId, question }]), fail("Could not ask that."));
      } else setCard({ n: cardN.current++, spec: r.card });
    } else if (r.kind === "menu") {
      if (lead) setPanelAt((n) => n + 1);
      else add.open({ threadId: data.threadId, name: thread.title ?? "" });
    }
  };

  const commandEnv = (): CommandEnv => ({
    data,
    thread,
    rows: win.rows,
    show: showResult,
    newKey: data.newKey,
    openFind: () => setFinding(true),
    openSearch: (q) => data.nav.openSearch?.(q),
    openAdd: () => add.open({ threadId: data.threadId, name: thread.title ?? "" }),
    ...(goesBack ? { openRewind: () => setRewindCard({ n: cardN.current++ }) } : {}),
    ...(data.nav.openPaneTab ? { openPane: data.nav.openPaneTab } : {}),
    startTalk: () => setTalkAt((n) => n + 1),
    send: (text) =>
      submit({ text, chips: [], files: [], folder: null, links: [], refs: [], mode: "queue", answers: "" }, "queue"),
  });

  /** `pressed`: an option the agent offered. Its words are only ever posted: they run no command and steer no helper. */
  const submit = (payload: ComposerSend, kind: SendKind, pressed = false): void => {
    // a slash command is not a message: it runs, and nothing is posted (a name that is not a command is an ordinary message)
    setCard(null); // the next send closes the card; a new command opens its own
    closeAsides();
    const route = payload.files.length === 0 && !pressed ? routeAt(payload.text, atNodes, otherFirsts) : null;
    // the box empties itself when a message is sent: when nothing was sent, the words are put back, so they are never lost
    // what the person has typed since is never overwritten: the words that were not sent go in front of it
    const keepWords = (): void => {
      const now = typedRef.current;
      const value = now.trim() === "" || now === payload.text ? payload.text : `${payload.text}\n${now}`;
      typedRef.current = value;
      setTyped(value);
      setSeed((sd) => ({ n: sd.n + 1, value }));
    };
    if (route !== null && route.kind === "ambiguous") {
      // nothing is sent and nothing is lost: the words stay in the box
      say(`${route.name} is a helper and also someone else in this chat. Pick one from the @ list`);
      keepWords();
      return;
    }
    if (route !== null && route.kind === "finished") {
      say(`${route.name} has finished. Ask in its chat`);
      keepWords();
      return;
    }
    if (route !== null && route.kind === "to") {
      const toHelper = route;
      if (steerBusy.current) {
        say(`Wait a moment: ${toHelper.node.name} is still taking your last message`);
        keepWords();
        return;
      }
      steerBusy.current = true;
      void Promise.resolve(
        data.call("chat.helper.steer", {
          threadId: toHelper.node.id,
          body: toHelper.body,
          idempotencyKey: data.newKey(),
        }),
      ).then(
        () => {
          steerBusy.current = false;
          // the box is emptied only once the helper has taken it, and only if it still holds what was sent: words typed since stay
          if (
            typedRef.current.trim() === "" ||
            typedRef.current === toHelper.body ||
            typedRef.current === payload.text
          ) {
            unsay();
            setTyped("");
            typedRef.current = "";
            setSeed((x) => (x.value === "" ? x : { value: "", n: x.n }));
          }
          say(`Sent to ${toHelper.node.name}. It reads it after the step it is on`);
          crew?.refresh();
        },
        () => {
          steerBusy.current = false;
          say(`${toHelper.node.name} could not take that. Your message is still in the box`);
          keepWords();
        },
      );
      return;
    }
    if (payload.files.length === 0 && !pressed && parseSlash(payload.text, pluginNames(data.pluginCommands?.())) !== null) {
      unsay();
      setTyped("");
      void runSlash(payload.text, commandEnv());
      return;
    }
    setSentOnPage((n) => n + 1); // sending brings the person's own message (and the reply after it) into view, wherever the feed was scrolled
    const key = (pressed ? PICKED : "") + data.newKey();
    const mentions = mentionsIn(payload.text, data.directory);
    const refs = act.sendRefs(payload);
    const files = payload.files.map((f) => ({
      name: f.name,
      ...(f.file !== undefined ? { file: f.file } : {}),
      ...(f.size !== undefined ? { size: f.size } : {}),
      ...(f.mime ? { mime: f.mime } : {}),
      ...(f.fileId !== undefined ? { fileId: f.fileId } : {}),
    }));
    const p: Pending = {
      key,
      body: payload.text,
      at: data.clock().now,
      state: "sending",
      kind: sendKind(kind, isWorking),
      mentions,
      working: isWorking,
      ...(files.length > 0 ? { files } : {}),
      ...(refs.length > 0 ? { refs } : {}),
      ...(also.current ? { alsoToChat: true } : {}),
    };
    if (also.current) {
      also.current = false;
      setAlso(false);
    }
    setPending((cur) => [...cur, p]);
    unsay();
    setTyped("");
    typedRef.current = "";
    setSeed((x) => (x.value === "" ? x : { value: "", n: x.n }));
    run(p);
  };

  const found = finding ? findMatches(win.rows, query) : [];
  // the message a search result or a fork's link opened on is marked like the current find match, for a few seconds. Only once it is drawn: the chat goes to it one time, and before that there is nothing to go to
  const matches = finding ? found : focusId !== null && win.rows.some((m) => m.messageId === focusId) ? [focusId] : [];
  const activeId = finding ? (found.length > 0 ? found[Math.min(matchAt, found.length - 1)] : undefined) : matches[0];
  // in the order the chat reads: a reply being written sits after the message that started it, before what was sent while it writes
  const timelineMessages = byOrder([
    ...win.rows,
    ...collect(liveView ? stillPending(pending, win.rows) : [], (p, i) =>
      pendingMessage(p, data.me.id, thread.threadId, (win.rows[win.rows.length - 1]?.threadSeq ?? 0) + 1 + i),
    ),
    ...ghosts,
  ]);
  const pendingState = new Map<string, "sending" | "failed">();
  for (const p of stillPending(pending, win.rows)) pendingState.set(`pending:${p.key}`, p.state);
  const coders = (crew?.status?.members ?? []).filter((x) => x.kind === "teammate");
  const coderThreads = new Set(coders.map((x) => x.id));
  const inRewind = (m: Message): boolean =>
    rewinds.some(
      (r) =>
        r.interrupted !== true &&
        ((m.threadSeq > r.afterSeq && m.threadSeq <= r.uptoSeq) ||
          // the line the server left ("Went back ...") is the folded row's own: one line while it is in force
          (m.kind === "system" && m.threadSeq === r.uptoSeq + 1 && /^Went back/.test(m.body))),
    );
  const folded = mergeCrewAnswer(
    hideCrewPosts(
      stripFromCoders(groupHelperStrips(foldHelperRows(timelineMessages.filter((m) => !inRewind(m)))), coderThreads),
      coderThreads,
      new Set(coders.flatMap((x) => (x.jobId ? [x.jobId] : []))),
    ),
  );
  const woven = data.activity
    ? weave(folded, data.activity.events).filter((m) => keepItem(m, data.activity!.show))
    : folded;
  // a channel, or a chat between people, is shared: its times read in the Space zone; a chat with only you and your agents reads in your own
  const sharedChat = thread.kind === "channel" || peopleIn(thread) >= 2;
  const items = timeline(woven, {
    meId: data.me.id,
    nameOf,
    kindOf: data.kindOf,
    ...(data.goneOf ? { goneOf: data.goneOf } : {}),
    clock: { ...data.clock(), ...(sharedChat ? { zones } : {}) },
    shared: sharedChat,
  }).filter((it) => !(thread.kind === "thread" && it.kind === "day")); // a thread has no day dividers: its root row and "N replies" lead
  const rowsBase = sessionItems(items, all, {
    meId: data.me.id,
    clock: { ...data.clock(), ...(sharedChat ? { zones } : {}) },
    nameOf,
    since: readTo,
    openedAt: openedAt.current,
    mentionsMe: (m) => mentionsIn(m.body, [{ kind: "person", id: data.me.id, name: data.me.name }]).length > 0,
  });
  const rows = withFolded(
    rowsBase,
    rewinds.map((r) => ({
      afterSeq: r.afterSeq,
      uptoSeq: r.uptoSeq,
      who: nameOf(r.by),
      mine: r.by === data.me.id,
      ...(r.interrupted ? { interrupted: true } : {}),
      ...(r.undoPointId !== undefined
        ? {
            undo: () =>
              void act
                .rewindTo(data, r.undoPointId!)
                .then(() => setRewinds((cur) => cur.filter((x) => x !== r)), fail("Could not undo that.")),
          }
        : {}),
      lines: timelineMessages
        .filter((m) => m.threadSeq > r.afterSeq && m.threadSeq <= r.uptoSeq && m.kind !== "system")
        .map((m) => ({
          id: m.messageId,
          who: m.author.kind === "agent" || m.author.id !== data.me.id ? nameOf(m.author.id) : "You",
          text:
            m.body
              .replace(/[*_`#>]+/g, "")
              .replace(/\s+/g, " ")
              .trim()
              .slice(0, 240) || "Posted a card",
          time: timeLabel(m.createdAt, data.clock()),
        })),
    })),
  );
  // a message of the person's that an agent has answered since: the line that says what it taught is then gone (shown once)
  const answered = new Set<string>();
  let agentAfter = false;
  for (let i = timelineMessages.length - 1; i >= 0; i--) {
    const m = timelineMessages[i]!;
    if (m.author.kind === "agent") agentAfter = true;
    else if (m.author.kind === "person" && agentAfter) answered.add(m.messageId);
  }
  const lastLive = [...timelineMessages].reverse().find((m) => data.streamOf(m.messageId) !== undefined);
  const lastStream = lastLive ? data.streamOf(lastLive.messageId) : undefined;
  const queued = queuedCount(timelineMessages, data.me.id, isWorking);
  const queuedIdsNow = queuedIds(timelineMessages, data.me.id, isWorking);
  const stillQ = stillQueued === null ? queuedIdsNow : queuedIdsNow.filter((id) => stillQueued.includes(id));
  const leadDriver = entryOf(accounts, leadNow?.accountRef)?.provider;
  // only the person whose turn it is steers it; anyone else's message goes in after it (the engine holds to this; a turn picked up mid-way names nobody until its next start)
  const runningFor = liveTurns.find((t) => t.state === "writing" && t.agentId === leadNow?.agentId)?.asker;
  const writingTurn = liveTurns.find((t) => t.state === "writing");
  const writingName = writingTurn ? nameOf(writingTurn.agentId) : undefined;
  const ownTurn = runningFor === undefined || runningFor === data.me.id;
  const canSteer = ownTurn && !(leadDriver !== undefined && act.CANNOT_STEER.has(leadDriver)); // a chat on Codex or Grok keeps its message queued: they read nothing mid-turn
  const helpers = (helpersQ.status === "loading" ? [] : helpersQ.data.helpers).filter((h) => h.status === "running");
  // the header chip counts from the crew read (the strip's own): how many are on it and how many wait for you; the pane opens on the overview
  // a long session says who works and who waits in its Overview and the docked question, so the header keeps only the name and its people
  const longChat = isLong(all);
  const crewChip = !longChat && crew?.status && crew.status.members.length > 0 ? crewChipOf(crew.status.totals) : null;

  /* ---------- menus: all open under the button that asked ---------- */
  const stopMenu = (x: number, y: number): void => {
    if (working.length === 1) {
      void act.stopAgent(data, working[0]).catch(fail("Could not stop it."));
      return;
    }
    menu.show(
      [
        ...collect(
          working,
          (id): MenuEntry => ({
            label: `Stop ${nameOf(id)}`,
            onSelect: () =>
              void act.stopAgent(data, id).then(() => say(`${nameOf(id)} stopped`), fail("Could not stop it.")),
          }),
        ),
        { separator: true },
        { label: "Stop everyone", danger: true, onSelect: () => void act.stopAll(data).catch(fail("Could not stop.")) },
      ],
      x,
      y,
      "other",
      { label: "Stop" },
    );
  };
  const helpersMenu = (x: number, y: number): void => {
    menu.show(
      [
        { head: `${helpers.length} ${helpers.length === 1 ? "helper" : "helpers"} running` } as MenuEntry,
        ...collect(
          helpers,
          (h): MenuEntry => ({
            label: `${h.title} · ${nameOf(h.agentId)}`,
            onSelect: () => data.nav.openThread(h.threadId),
          }),
        ),
      ],
      x,
      y,
      "other",
      { label: "Helpers" },
    );
  };
  const island = islandView(openQs, putAway, islandAt, longChat ? new Set<string>() : cardsInView);
  const typingNames: readonly string[] = [
    ...(data.typing ?? []),
    ...typingIds.map((id) => nameOf(id).split(" ")[0] ?? nameOf(id)),
  ];
  // a face or a name opens by what it is: a helper (its thread) opens as the helper chat; a person or an agent goes to the host, which opens a profile or an agent page
  const allHelpers = helpersQ.status === "loading" ? [] : helpersQ.data.helpers;
  const openFace = (id: string): void => {
    if (
      faceDoor(
        allHelpers.map((h) => h.threadId),
        id,
      ) === "helper"
    )
      data.nav.openThread(id);
    else data.nav.openAgent(id);
  };
  // the count is everyone who is here, people and agents, as the "Who's here" list names them (G2)
  const hereCount = new Set([...thread.members.map((m) => m.id), ...thread.agents.map((a) => a.agentId)]).size;
  const peopleMenu = (x: number, y: number): void => add.showPeople({ thread, x, y, onOpenAgent: openFace });
  /** Star, Mute, Add people, Copy link, Leave or Delete: what the sidebar row's menu carries, from the same builder, for the open chat (G4: the head menu's "More"). */
  const housekeeping = (): MenuEntry[] => {
    const setMute = (on: boolean): void => {
      setHdr((h) => ({ ...h, muted: on }));
      void menuApi.setMute("thread", data.threadId, on).catch(() => {
        setHdr((h) => ({ ...h, muted: !on }));
        say("That did not go through.");
      });
    };
    const copyLink = (): void => {
      const link = itemLink("chat", data.threadId);
      if (link === "") copyLinkText("");
      else {
        data.copy(link);
        say("Link copied");
      }
    };
    if (thread.kind !== "chat")
      return [
        { label: hdr.muted ? "Unmute" : "Mute", onSelect: () => setMute(!hdr.muted) },
        { label: "Copy link", onSelect: copyLink },
      ];
    return chatMenu(
      {
        starred: hdr.starred,
        unread: false,
        local: false,
        archived: hdr.archived,
        withPeople: thread.agents.length === 0,
        muted: hdr.muted,
      },
      {
        open: () => undefined,
        rename: () => setRenamingChat(true),
        star: (on) => {
          setHdr((h) => ({ ...h, starred: on }));
          void Promise.resolve(
            data.call("stars.toggle", { resource: { type: "thread", id: data.threadId }, on }),
          ).catch(() => {
            setHdr((h) => ({ ...h, starred: !on }));
            say("That did not go through.");
          });
        },
        markRead: () => undefined,
        markUnread: () => undefined,
        mute: setMute,
        archive: () => undefined,
        unarchive: () => undefined,
        leave: () =>
          void Promise.resolve(data.call("threads.leave", { threadId: data.threadId })).then(
            () => say("You left this chat."),
            fail("Could not leave."),
          ),
        remove: () =>
          menu.show(
            [
              { head: "Delete this chat? It is hidden for you and can be restored for a while." },
              {
                label: "Delete chat",
                danger: true,
                onSelect: () =>
                  void Promise.resolve(data.call("threads.delete", { threadId: data.threadId })).then(
                    () => say("Chat deleted."),
                    fail("Could not delete."),
                  ),
              },
              { label: "Cancel" },
            ],
            moreAt.current.x,
            moreAt.current.y,
            "other",
          ),
        addPeople: () => add.open({ threadId: data.threadId, name: thread.title ?? "" }),
        copyLink,
      },
      { open: false, read: false },
    ).filter((e) => !("label" in e && (e.label === "Archive" || e.label === "Unarchive")));
  };
  const moreEntries = (): MenuEntry[] => {
    const switchEntry: MenuEntry[] =
      hasSwitch(thread) && repliesSwitch.on !== null
        ? [
            {
              label: SWITCH_TITLE,
              checked: repliesSwitch.on,
              ...(repliesSwitch.on ? { hint: SWITCH_NOTE } : {}),
              onSelect: () => repliesSwitch.set(!repliesSwitch.on),
            },
          ]
        : [];
    if (hasPickSwitch(thread) && pickSwitch.on !== null)
      switchEntry.push({
        label: PICK_TITLE,
        checked: pickSwitch.on,
        ...(pickSwitch.on ? { hint: PICK_NOTE } : {}),
        onSelect: () => pickSwitch.set(!pickSwitch.on),
      });
    const zoneNote: MenuEntry[] = sharedChat
      ? [
          {
            head: `Times here use ${zoneName(zones.space)}, the Space's time zone${zones.viewer !== zones.space && offsetMinAt(Date.now(), zones.viewer) !== offsetMinAt(Date.now(), zones.space) ? ". Hover a time to see yours" : ""}`,
          } as MenuEntry,
        ]
      : [];
    return [
      ...zoneNote,
      ...chatHeaderEntries(
        {
          withAgent: lead !== undefined,
          withPeople: thread.kind === "chat" && thread.agents.length === 0,
          planOn: mode === "plan",
          muted: hdr.muted,
          archived: hdr.archived,
          working: isWorking,
          archivable: thread.kind === "chat",
        },
        {
          plan: () => chooseChatMode(mode === "plan" ? "ask" : "plan"),
          fork: () => void runSlash("/fork", commandEnv()),
          ...(goesBack ? { rewind: () => setRewindCard({ n: cardN.current++ }) } : {}),
          find: () => setFinding(true),
          ...(data.nav.openPaneTab ? { kept: () => data.nav.openPaneTab?.("kept") } : {}),
          exportMd: () => void runSlash("/export md", commandEnv()),
          mute: (on) => {
            setHdr((h) => ({ ...h, muted: on }));
            void menuApi.setMute("thread", data.threadId, on).catch(() => {
              setHdr((h) => ({ ...h, muted: !on }));
              say("That did not go through.");
            });
          },
          archive: () =>
            void Promise.resolve(data.call("threads.archive", { threadId: data.threadId })).then(() => {
              setHdr((h) => ({ ...h, archived: true }));
              say("Archived. It left your list; an @mention brings it back.");
            }, fail("Could not archive.")),
          unarchive: () =>
            void Promise.resolve(data.call("threads.unarchive", { threadId: data.threadId })).then(() => {
              setHdr((h) => ({ ...h, archived: false }));
              say("Back in your list.");
            }, fail("Could not unarchive.")),
          stopAll: () => void act.stopAll(data).catch(fail("Could not stop.")),
          more: () => menu.show(housekeeping(), moreAt.current.x, moreAt.current.y, "other", { label: "Chat" }),
          extra: [
            ...switchEntry,
            {
              label: SWITCH_LABEL,
              checked: !chatMemory(thread.threadId).remember,
              onSelect: () => flipChatMemory(thread.threadId, data.call, say),
            },
            ...connectEntries(thread, data.nav),
          ],
        },
      ),
    ];
  };
  const moreMenu = (x: number, y: number): void => {
    moreAt.current = { x, y };
    menu.show(moreEntries(), x, y, "other", { label: "Chat" });
  };
  // in a project's frame the page draws these in its own header (conversation/frame.ts). The controls are built here, and a small child hands them over: hooks cannot sit down here, after the early returns above.
  const frameFeed: FrameControls | null = frame
    ? {
        find: { active: finding, toggle: () => setFinding((f) => !f) },
        pane: { toggle: () => data.nav.togglePane() },
        helpers: crewChip
          ? {
              label: crewChip.label,
              badge: crewChip.active > 0 ? crewChip.active : crewChip.total,
              onPress: () => crew!.show(null),
            }
          : helpers.length > 0
            ? {
                label: `${helpers.length} ${helpers.length === 1 ? "helper" : "helpers"} running`,
                badge: helpers.length,
                onPress: helpersMenu,
              }
            : null,
        stop: isWorking ? { label: stopLabel(working, nameOf), onPress: stopMenu } : null,
        chatEntries: moreEntries,
      }
    : null;

  /* ---------- the message actions, one object for every row ---------- */
  const muteOffer = muteOfferFor(all, data.me.id, (id, person) => muteSeen.current.has(id) || mutedHere.has(person));
  if (muteOffer) rememberMuteSeen(muteOffer);
  const host: BlockHost = {
    invoke: (cap, input) => data.call(cap, input),
    draft: (text) => fillComposer(text),
    meId: data.me.id,
    nameOf,
    ...(data.nav.openUrl ? { openUrl: data.nav.openUrl } : {}),
    open: (tab, input) => {
      const id = Object.values(input).find((v): v is string => typeof v === "string");
      data.nav.openBeside(tab, id ?? "");
    },
  };
  const openDetails = data.nav.openDetails;
  // a plain object (no hook below the early returns): the card and the tab read by message id, and the read is kept per reply
  const details = openDetails
    ? {
        read: (messageId: string) => readReplyDetails(data.call as Call, thread.threadId, messageId),
        open: (messageId: string) => openDetails(thread.threadId, messageId),
        meId: data.me.id,
        nameOf,
      }
    : undefined;
  // in a reply thread under a channel, "in this chat" means in the channel, and adding needs the channel's manage check, the same as in the channel itself (review M4)
  const notHereLineOf = (m: Message) =>
    notInChatLine(m, {
      meId: data.me.id,
      members: new Set([...thread.members.map((x) => x.id), ...(underChannel ? underChannel.members : [])]),
      agents: new Set(thread.agents.map((a) => a.agentId)),
      directory: data.directory,
      mayAdd: channelHere !== null ? mayManageChannel : true,
      dismissed: notHereGone,
    });
  const notHereSig = (m: Message): string | undefined => {
    const l = notHereLineOf(m);
    return l
      ? `${l.text}|${l.button ?? ""}|${notHereBusy === m.messageId ? "busy" : ""}|${notHereError[m.messageId] ?? ""}`
      : undefined;
  };
  // the note for a message still waiting for the agent's next step sits under that message (the last of them when several wait)
  const queueUnder = (m: Message): ReactElement | null => {
    const at = stillQ.indexOf(m.messageId);
    if (!q || at < 0) return null;
    return (
      <QueueLine
        note={queueNote(1, lead ? nameOf(lead.agentId) : "", canSteer, ownTurn)}
        onEdit={() => {
          const id = m.messageId;
          const words = m.body;
          void act.takeBackQueued(data, thread.threadId, id).then((ok) => {
            if (ok) {
              setPending((cur) => cur.filter((p) => p.messageId !== id));
              setSeed((sd) => ({ n: sd.n + 1, value: words }));
            } else say("It was already read, so it cannot be edited now.");
          }, fail("Could not take it back."));
        }}
        onSendNow={() =>
          void act.sendQueuedNow(data, thread.threadId, m.messageId).catch(fail("Could not send it now."))
        }
      />
    );
  };
  const notHereFor = (m: Message): ReactElement | null => {
    const line = notHereLineOf(m);
    if (!line) return null;
    const addAll = (): void => {
      setNotHereBusy(m.messageId);
      setNotHereError((cur) => {
        const { [m.messageId]: _gone, ...rest } = cur;
        return rest;
      });
      // the same calls the Add people sheet makes: people join (a channel's through channels.members.add), agents are added to the chat
      const people = line.who.filter((x) => x.kind === "person").map((x) => x.id),
        agents = line.who.filter((x) => x.kind === "agent").map((x) => x.id);
      const addPeople =
        people.length === 0
          ? Promise.resolve<unknown>(null)
          : channelHere !== null
            ? Promise.resolve(
                data.call("channels.members.add", {
                  channelId: channelHere,
                  personIds: people,
                  mentionedIn: m.messageId,
                }),
              )
            : people.reduce<Promise<unknown>>(
                (at, personId) =>
                  at.then(() =>
                    data.call("threads.members.add", { threadId: thread.threadId, personId, mentionedIn: m.messageId }),
                  ),
                Promise.resolve(),
              );
      // in a chat a mentioned agent already joined on the post (chat.post); a channel's agents are its managers' to add, through the channel, as the people are
      const done = agents.reduce<Promise<unknown>>(
        (at, agentId) =>
          at.then(() =>
            channelHere !== null
              ? data.call("channels.agents.add", { channelId: channelHere, agentId })
              : data.call("threads.add_agent", { threadId: thread.threadId, agentId, mode: "listen" }),
          ),
        addPeople,
      );
      void done.then(
        () => setNotHereBusy(null),
        (e: unknown) => {
          setNotHereBusy(null);
          setNotHereError((cur) => ({ ...cur, [m.messageId]: `${addFailedWords(e)}` }));
        },
      );
    };
    const dismiss = (): void =>
      setNotHereGone((cur) => {
        const next = new Set([...cur, m.messageId]);
        writeDismissed(dismissKey, next);
        return next;
      });
    const err = notHereError[m.messageId];
    return (
      <NotInChatBar
        place="message"
        testID={`not-in-chat-${m.messageId}`}
        textTestID="not-in-chat-text"
        addTestID="not-in-chat-add"
        text={err ?? line.text}
        add={
          line.button && !err
            ? { label: line.button, onPress: addAll, disabled: notHereBusy === m.messageId }
            : undefined
        }
        onDismiss={dismiss}
      />
    );
  };
  // a live reply is held for the person when the newest agent message still carries a question or approval waiting for them
  const lastAgentMsg = [...all].reverse().find((x) => x.author.kind === "agent");
  const heldForYou = lastAgentMsg?.blocks.some((b) => b.state === "waiting") === true;
  // "No agent will reply. @mention one": once, under your newest message that nobody will answer (not in the column, not under every message); it goes when an agent is mentioned or answers
  const unansweredNow =
    isClosed(thread) || isWorking
      ? null
      : unansweredOwn(thread, win.rows, data.me.id, data.directory, (id) => replies.has(id));
  const unled = nobodyLeads(thread);
  const quietWords = unled ? "Nobody leads this project. Pick a lead" : "No agent will reply. @mention one";
  const noAgentUnder = (m: Message): ReactElement | null =>
    unansweredNow && unansweredNow.messageId === m.messageId && !notHereFor(m) ? (
      <View testID="no-agent-line" style={st.lineBox}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={unled ? quietWords : "No agent will reply. Ask an agent about your message"}
          accessibilityHint={unled ? "Opens the list of agents" : "Opens the list of this channel's agents"}
          testID="no-agent-ask"
          onPress={(e) => {
            const box = (
              e as unknown as { currentTarget?: { getBoundingClientRect?: () => { left: number; top: number } } }
            ).currentTarget?.getBoundingClientRect?.();
            openAskPicker(m.messageId, box?.left ?? 16, box?.top ?? 0, unled);
          }}
        >
          <Text style={[st.lineText, st.quietLine]}>{quietWords}</Text>
        </Pressable>
      </View>
    ) : null;
  const actions: MessageActions = {
    heldForYou,
    belowMine: (m) => notHereFor(m) ?? queueUnder(m) ?? noAgentUnder(m),
    host,
    copy: (t) => {
      data.copy(t);
      say("Copied");
    },
    // one message's own link, /open/message/<threadId>/<messageId>: it opens the chat on that message, through reach
    copyLink: (id) => {
      const link = messageLink(data.threadId, id);
      if (link === "") copyLinkText("");
      else {
        data.copy(link);
        say("Link copied");
      }
    },
    edit: (id, body) => {
      // an edit that adds an @mention asks that agent once, as if it had been named when sent (owner ruling, 3 Nov); the fixed ask id keeps a second edit from asking again
      const before = all.find((x) => x.messageId === id)?.body ?? "";
      const added = addedAgentMentions(
        before,
        body,
        data.directory,
        thread.agents.map((a) => a.agentId),
      );
      void act.editMessage(data, id, body).then(() => {
        for (const agentId of added) askAbout(id, agentId);
      }, fail("Could not save the edit."));
    },
    setPinned: (id, pinned) => void act.setPinned(data, id, pinned).catch(fail("Could not pin it.")),
    react: (id, emoji, remove) => void act.react(data, id, emoji, remove).catch(fail("Could not react.")),
    openThread: (id) =>
      void act
        .openMessageThread(data, id)
        .then(
          (tid) =>
            data.nav.openSideThread && thread.kind !== "thread"
              ? data.nav.openSideThread(data.threadId, id, tid)
              : data.nav.openThread(tid),
          fail("Could not open the replies."),
        ),
    remove: (id) => void act.deleteMessage(data, id).catch(fail("Could not delete it.")),
    askRemove: (id) => setDeleting(id),
    ...(data.alsoSent ? { alsoSent: data.alsoSent } : {}),
    ...(thread.kind === "thread" ? { faceInThread: true } : {}),
    openAgent: openFace,
    openBeside: data.nav.openBeside,
    ...(data.nav.openGoal ? { openGoal: data.nav.openGoal } : {}),
    answer: (blockId, answer) =>
      act.answerBlock(data, blockId, answer).then(
        () => true,
        (e: unknown) => {
          fail("Could not send the answer.")(e);
          return false;
        },
      ),
    reply: (text) =>
      submit({ text, chips: [], files: [], folder: null, links: [], refs: [], mode: "queue", answers: "" }, "queue", true),
    approvePlan: (planId) =>
      void act
        .approvePlan(data, planId)
        .then(() => say("Plan approved. The steps run and tick off in the card."), fail("Could not approve the plan.")),
    retryTurn: (turnId) => void act.retryTurn(data, turnId).catch(fail("Could not retry.")),
    regenerate: (messageId) => void act.regenerate(data, messageId).catch(fail("Could not ask again.")),
    markUnreadFrom: (seq) =>
      void act
        .markUnreadFrom(data, seq)
        .then(() => say("Marked unread from that message."), fail("Could not mark it unread.")),
    turnDetail: (turnId) => act.turnDetail(data, turnId),
    accountReady: () => act.hasWorkingAccount(data),
    errorNext: (key, turnId) =>
      void act
        .errorAction(
          data,
          key,
          turnId,
          say,
          data.nav.openSpaceAiKey ? { spaceKey: data.nav.openSpaceAiKey } : undefined,
        )
        .catch(fail("Could not do that.")),
    canSetSpaceKey: spaceKeyAdmin,
    ...(data.changes ? { changes: data.changes } : {}),
    // a Personal Space has no Space key and no admin to ask: nothing about one is said there
    ...(data.nav.openSpaceAiKey ? {} : { noSpaceKey: true }),
    retrySend: (id) => {
      const p = pending.find((x) => `pending:${x.key}` === id);
      if (p) {
        setPending((cur) => collect(cur, (x) => (x.key === p.key ? { ...x, state: "sending" as const } : x)));
        unsay();
        run(p);
      }
    },
    discardSend: (id) => {
      setPending((cur) => cur.filter((x) => `pending:${x.key}` !== id));
      unsay();
    },
    // a message's menu opens at the pointer and flips to the left at the window's right edge and upward above the composer (owner, 16 Nov)
    showMenu: (entries, x, y, label, source) =>
      menu.show(entries, x, y, source ?? "context", { label }, { flip: true, bottomLimit: composerTop() - 8 }),
    ...(lead
      ? {
          liveCard: {
            call: data.call,
            now: () => data.clock().now,
            ...(data.spaceUrl ? { spaceUrl: data.spaceUrl } : {}),
            openComputer: (agentId: string) => data.nav.openBeside("computer", agentId),
            agentId: lead.agentId,
            viewer: data.me.id,
          },
        }
      : {}),
    ...(data.terminal
      ? {
          runCode: {
            deps: { call: data.call, newKey: data.newKey },
            team: data.personal !== true,
            nameOf: (id: string) => data.nameOf(id),
            now: () => data.clock().now,
            copy: (t: string) => data.copy(t),
            openTerminal: (id: string) => data.nav.openBeside("terminal", id),
          },
        }
      : {}),
    ...(data.terminal
      ? {
          terminalCard: {
            deps: { call: data.call, newKey: data.newKey },
            ...(lead ? { agentId: lead.agentId } : {}),
            copy: (t: string) => data.copy(t),
            openTerminal: (id: string) => data.nav.openBeside("terminal", id),
          },
        }
      : {}),
    // a sign-in card is shown in any chat, channel or not, whatever the chat leads or the shell offers: it only needs the person's calls and the two places it opens
    signinCard: {
      call: data.call,
      me: data.me.id,
      nameOf: (id: string) => data.nameOf(id),
      openComputer: (agentId: string) => data.nav.openBeside("computer", agentId),
      workspace: data.workspace,
      // Open terminal opens that terminal, full screen: the sheet needs only the chat's own calls, connection and clock
      terminal: {
        screens: data.screens,
        call: data.call,
        connection: data.connection,
        space: { id: "", name: data.spaceName ?? "" },
        team: data.personal !== true,
        newKey: data.newKey,
        ...(data.spaceUrl ? { spaceUrl: data.spaceUrl } : {}),
        clock: data.clock,
        nav: {
          openTerminal: () => undefined,
          closeTab: () => undefined,
          openList: () => undefined,
          openRules: () => undefined,
          openAgent: data.nav.openAgent,
        },
      } as never,
    },
    ...(data.mountSheet
      ? { mountCard: { agents: thread.agents.map((a) => ({ id: a.agentId, name: nameOf(a.agentId) })), data } }
      : {}),
    ...(memoryEntries ? { memoryEntries } : {}),
    ...(details ? { details } : {}),
    pickReaction: (id, x, y) => setPicker({ id, x, y }),
    humanChat: thread.agents.length === 0,
    ...(goesBack ? { rewind: (id: string) => setRewindCard({ n: cardN.current++, messageId: id }) } : {}),
    ...(thread.agents.length === 0 || thread.kind === "channel"
      ? {}
      : {
          fork: (id: string) =>
            void act.forkChat(data, id, data.newKey()).then((next) => {
              say("Branched into a new chat, linked back to this one");
              data.nav.openThread(next);
            }, fail("Could not fork it.")),
        }),
    ...(thread.kind === "channel" && thread.agents.length > 0
      ? { askAgent: (id: string, x: number, y: number) => openAskPicker(id, x, y) }
      : {}),
    makeTask: (id) => {
      const m = all.find((x) => x.messageId === id);
      if (!m) return;
      void act.makeTask(data, thread, m, data.newKey()).then(() => undefined, fail("Could not make the task.")); // the card in the thread says it and opens it; the person stays where they are
    },
    files: data,
    // the buttons on an agent's cards from the person's own Chrome (browser.chrome.act): they act only for the person whose Chrome it is, and say why when it is not open here
    chrome: {
      send: async (h, edits) => {
        const r = (await data.call("browser.chrome.act", {
          action: "send",
          agentId: h.agentId,
          heldId: h.heldId,
          ...(edits ? { edits } : {}),
          threadId: thread.threadId,
          idempotencyKey: `chrsend:${h.heldId}`,
        })) as { done: boolean };
        return { sent: r.done };
      },
      drop: async (h, reason) => {
        await data.call("browser.chrome.act", {
          action: "drop",
          agentId: h.agentId,
          heldId: h.heldId,
          threadId: thread.threadId,
          summary: h.summary,
          ...(reason ? { reason } : {}),
          idempotencyKey: `chrdrop:${h.heldId}`,
        });
      },
      watch: async (agentId) => {
        await data.call("browser.chrome.act", { action: "watch", agentId, idempotencyKey: data.newKey() });
      },
      takeOver: async (agentId) => {
        await data.call("browser.chrome.act", { action: "takeover", agentId, idempotencyKey: data.newKey() });
      },
    },
    // an agent's message for its person, read by the teammate it went to: they can mute that person's agents for the rest of their day (lane l-agentdm)
    agentMute: {
      me: data.me.id,
      offerFor: muteOffer,
      mute: (personId: string) =>
        void Promise.resolve(data.call("chat.agent_dm.mute", { personId })).then(() => {
          setMutedHere((cur) => new Set([...cur, personId]));
          const first = nameOf(personId).split(" ")[0];
          say(`Muted for today. ${first ? `${first}'s agents wait` : "Their agents wait"} until tomorrow.`);
        }, fail("Could not mute them.")),
    },
    ...(data.activityOf ? { activityOf: (id: string) => data.activityOf!(id) } : {}),
    nameOf,
    ...(data.nav.openHooks
      ? { openHooks: (hookId: string | undefined) => data.nav.openHooks?.(thread.threadId, hookId) }
      : {}),
    openMessage: (threadId, messageId) =>
      messageId === "" ? data.nav.openThread(threadId) : data.nav.openThread(threadId, messageId),
    ...(crew
      ? {
          crew: {
            status: crew.status,
            selected: crew.selected,
            peek: (id: string) => crew.show(id),
            openPane: () => crew.show(null),
            refresh: () => crew.refresh(),
            nodes: crew.nodes,
            ...(crew.mayRetry !== undefined ? { mayRetry: crew.mayRetry } : {}),
            stopAll: () => void act.stopHelpers(data).then(() => crew.refresh(), fail("Could not stop the helpers.")),
            retry: (id: string) =>
              void act
                .retryHelper(data, id, data.newKey())
                .then(() => crew.refresh(), fail("Could not start it again.")),
            merge: (jobIds: readonly string[]) =>
              void Promise.all(
                jobIds.map((jobId) => data.call("engine.crew.merge", { jobId, idempotencyKey: data.newKey() })),
              ).then(() => {
                crew.refresh();
              }, fail("Could not merge it.")),
          },
        }
      : {}),
    share: (id, x, y) =>
      void act.shareTargets(data, thread.threadId).then((targets) => {
        const entries: MenuEntry[] = [];
        for (const to of targets)
          entries.push({
            label: to.label,
            onSelect: () =>
              void act.shareTo(data, thread.threadId, id, to, data.newKey()).catch(fail("Could not share it.")),
          });
        if (entries.length === 0)
          entries.push({ label: "No one to share with", disabled: true, onSelect: () => undefined } as MenuEntry);
        menu.show(entries, x, y, "context", { label: "Share to" });
      }, fail("Could not list where to share it.")),
  };
  // what the rows get: the same data, with every function swapped for one that never changes (so a row the list skips still does the latest thing)
  const rowActions = stableActions(delegates.current, actions);

  const inThread = new Map(thread.agents.map((a) => [a.agentId, a.mode] as const));
  const dirId = (name: string, kind: "agent" | "person"): string | undefined =>
    data.directory.find((c) => c.kind === kind && c.name === name)?.id;
  const noteFor = (x: ListItem, kind: "agent" | "person"): ListItem => {
    const name = typeof x === "string" ? x : x.t;
    const id = (typeof x === "string" ? undefined : x.ref) ?? dirId(name, kind);
    const base = typeof x === "string" ? { t: x } : x;
    // the menu groups as the prototype draws them: the agents in this chat (Lead, Teammate), People (Member), and the agents to Bring in
    const inChat =
      kind === "agent"
        ? id !== undefined && inThread.has(id)
        : id !== undefined && thread.members.some((m) => m.id === id);
    const mineAssistant = kind === "agent" && id !== undefined && id === data.assistantId;
    const group = kind === "agent" ? (inChat || mineAssistant ? "Agents in this chat" : "Bring in") : "People";
    const where =
      kind === "agent"
        ? mineAssistant
          ? "Yours"
          : inChat
            ? inThread.get(id!) === "lead"
              ? "Lead"
              : "Teammate"
            : "Agent"
        : inChat
          ? "Member"
          : "Space";
    return {
      ...base,
      group,
      kind: kind === "agent" ? "Agent" : "Person",
      ...(id ? { ref: id } : {}),
      s: base.s ? `${base.s} \u00b7 ${where}` : where,
    };
  };
  // a guest is offered only the agents this chat allows (mentionable)
  const lists = {
    ...data.lists,
    agents: (data.lists.agents ?? [])
      .map((x) => noteFor(x, "agent"))
      .filter((x) => mentionable(x, data.me.guest === true, inThread))
      .concat(
        atHelpers.map((h) => ({
          t: otherFirsts.some((o) => o.toLowerCase() === h.name.split(" ")[0]!.toLowerCase())
            ? `${h.name.split(" ")[0]} (helper)`
            : h.name,
          kind: "Helper",
          s: h.title,
          ref: h.id,
        })),
      ),
    people: (data.lists.people ?? []).map((x) => noteFor(x, "person")),
    commands: commandItems(data.pluginCommands?.(), thread.kind === "chat" && thread.agents.length > 0),
  };
  const mode: ChatMode = modeOver ?? modeOf(thread);
  const chooseChatMode = (m: ChatMode): void => {
    setModeOver(m);
    void setChatMode(data, m).then(
      () =>
        say(
          m === "plan"
            ? "Plan mode is on: the agent plans and changes nothing until you approve"
            : m === "auto"
              ? "Auto: the agent acts on its own. What others would see goes only if you asked for it"
              : m === "never"
                ? "Never ask: the agent works on and never stops for a permission. What it may not do is refused"
                : "Ask first: the agent asks before it changes or sends anything",
        ),
      () => {
        setModeOver(null);
        say("Could not change the mode. Try again.");
      },
    );
  };
  const contexts = new Map<string, { used: number; window: number } | null>();
  if (lead && leadUsage !== "loading") contexts.set(lead.agentId, leadUsage?.context ?? null);
  const composerAgents = stripAgents(
    thread,
    nameOf,
    accounts ?? [],
    contexts,
    new Set(lead && leadPickOff ? [lead.agentId] : []),
  );
  // a person @mentioned who is not in a private chat: Add them (the chat becomes a group chat)
  const personMention =
    thread.kind === "chat"
      ? mentionsIn(
          typed,
          data.directory.filter(
            (c) => c.kind === "person" && c.id !== data.me.id && !thread.members.some((m) => m.id === c.id),
          ),
        )[0]
      : undefined;
  const closed = isClosed(thread);
  const parked = !closed && parkedAtLimit(win.rows[win.rows.length - 1], hopLimit, isWorking);
  // an Ask drawn in its own pane is already titled Ask Vyre: the quiet "Ask pane" line is for an Ask opened in Chats
  const note = data.head || (compact && thread.kind === "ask") ? "" : threadKindNote(thread, nameOf);
  const title = titleOf(thread, nameOf, data.me.id);
  // a direct chat is named for the other person and wears their face
  const dmWith = directWith(thread, data.me.id);
  const q = queueNote(queued, lead ? nameOf(lead.agentId) : "", canSteer, ownTurn);

  // A mounted folder or file dragged from Files is shared with this chat's agents (desktop); the line says so and can take it back
  const dropShare = (e: { preventDefault: () => void; dataTransfer?: { getData?: (t: string) => string } }): void => {
    const items = droppedOf(e.dataTransfer?.getData?.("text/plain") ?? "");
    if (items.length === 0) return;
    e.preventDefault();
    const agents = thread.agents.map((a) => ({ id: a.agentId, name: nameOf(a.agentId) }));
    if (agents.length === 0) {
      say("No agent in this chat.");
      return;
    }
    void shareWithAgents(data, items, agents, data.newKey()).then((done) => {
      speak(sharedLine(done), {
        label: "Undo",
        run: () => {
          unsay();
          void undoShare(data, done.grants).then(() => say("Taken back."), fail("Could not take it back."));
        },
      });
    }, fail("Could not share that."));
  };
  // The whole pane is a drop zone: files dropped anywhere on it go to this chat's composer tray; a mounted folder dragged from Files is shared (above). A react-native View
  // drops drag props on the web, so the zone is ui/FileDrop's own element.
  const takeShare = (dt: TransferLike): boolean => {
    let took = false;
    dropShare({
      preventDefault: () => {
        took = true;
      },
      dataTransfer: dt as { getData?: (t: string) => string },
    });
    return took;
  };
  return (
    <DropRoute testID="conversation-drop" style={ROUTE_STYLE} onOther={takeShare}>
      <View testID="conversation" accessibilityLabel={`Conversation, ${title}`} style={st.root}>
        <FrameFeed frame={frame} feed={frameFeed} />
        {compact || inFrame ? null : (
          <View testID="conversation-head" accessibilityRole="header" style={st.head}>
            {mobileBack ? (
              <IconButton icon="back" label="Back" size={32} testID="conversation-back" onPress={() => mobileBack()} />
            ) : null}
            {renaming ? (
              <RenameField
                value={title}
                testID="conversation-rename"
                label="Rename this chat"
                style={st.rename}
                onDone={(v) => {
                  setRenaming(false);
                  if (v !== null)
                    void Promise.resolve(data.call("threads.update", { threadId: thread.threadId, title: v })).catch(
                      fail("Could not rename it."),
                    );
                }}
              />
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Rename ${title}`}
                testID="conversation-title-button"
                {...(Platform.OS === "web" ? ({ title: "Rename" } as object) : {})}
                onPress={() => {
                  if (thread.kind === "chat" || thread.kind === "channel") setRenaming(true);
                }}
                style={({ hovered }: { hovered?: boolean }) => [st.titleBtn, hovered === true && st.titleOver]}
              >
                {dmWith ? <Face name={title} seedId={dmWith} kind="person" size={20} /> : null}
                <Text numberOfLines={1} testID="conversation-title" style={st.title}>
                  {title}
                </Text>
              </Pressable>
            )}
            {chapterNow !== "" ? (
              <Text numberOfLines={1} testID="conversation-chapter" style={st.chapterNow}>
                {chapterNow}
              </Text>
            ) : null}
            {/* a chat that is not being remembered says so here, beside its name, and a press remembers it again; while it remembers nothing is drawn. The composer holds
                nothing about memory (owner, 16 Nov 2026: "it doesnt belong there in the composer"): the switch itself is in the chat's menu */}
            <MemorySwitch threadId={thread.threadId} call={data.call} say={say} />
            <View style={{ flex: 1 }} />
            {/* offline is said once, by the pill at the top of the window: the chat's own header says nothing, so the header never shifts */}
            {crewChip ? (
              // the head is quiet while agents work: one small mark with a count, never a text pill beside the title (the prototype's head has no marker)
              <IconButton
                icon="helper"
                label={crewChip.label}
                badge={crewChip.active > 0 ? crewChip.active : crewChip.total}
                testID="helpers-button"
                onPress={() => crew!.show(null)}
              />
            ) : helpers.length > 0 ? (
              <IconButton
                icon="helper"
                label={`${helpers.length} ${helpers.length === 1 ? "helper" : "helpers"} running`}
                badge={helpers.length}
                testID="helpers-button"
                onPress={helpersMenu}
              />
            ) : null}
            <PeopleCount
              count={hereCount}
              label={`${hereCount} in this chat`}
              testID="participants-button"
              onPress={peopleMenu}
            />
            <IconButton
              icon="pane"
              label="Show or hide the pane"
              testID="pane-button"
              onPress={() => data.nav.togglePane()}
            />
            <IconButton icon="more" label="More" testID="more-button" onPress={moreMenu} />
          </View>
        )}
        {finding ? (
          <View testID="find-bar" accessibilityRole="search" style={st.find}>
            <Glyph name="search" size={14} color="var(--ink-3)" />
            <TextInput
              autoFocus
              testID="find-input"
              accessibilityLabel="Find in chat"
              placeholder="Find in this chat"
              placeholderTextColor="var(--ink-4)"
              value={query}
              onChangeText={(t) => {
                setQuery(t);
                setMatchAt(0);
              }}
              onKeyPress={(e) => {
                const k = (e as unknown as { nativeEvent: { key: string; shiftKey?: boolean } }).nativeEvent;
                if (k.key === "Escape") {
                  setFinding(false);
                  setQuery("");
                } else if (k.key === "Enter" && matches.length > 0)
                  setMatchAt((i) =>
                    k.shiftKey ? (i - 1 + matches.length) % matches.length : (i + 1) % matches.length,
                  );
              }}
              style={st.findInput}
            />
            <Text testID="find-count" accessibilityLiveRegion="polite" style={st.meta}>
              {matchLine(matches.length, Math.min(matchAt, Math.max(0, matches.length - 1)), query)}
            </Text>
            <IconButton
              icon="up"
              label="Previous match"
              size={24}
              testID="find-prev"
              onPress={() => matches.length > 0 && setMatchAt((i) => (i - 1 + matches.length) % matches.length)}
            />
            <IconButton
              icon="chevd"
              label="Next match"
              size={24}
              testID="find-next"
              onPress={() => matches.length > 0 && setMatchAt((i) => (i + 1) % matches.length)}
            />
            <IconButton
              icon="x"
              label="Close find"
              size={24}
              testID="find-close"
              onPress={() => {
                setFinding(false);
                setQuery("");
              }}
            />
          </View>
        ) : null}
        <SessionPublisher messages={all} meId={data.me.id} jump={(id) => setFocusId(id)} />
        <CatchUpLine
          onSince={setReadTo}
          onJump={(id) => setFocusId(id)}
          newest={live[live.length - 1]?.messageId ?? ""}
          newestSeq={live[live.length - 1]?.threadSeq ?? 0}
          credit={(id) => {
            const m = all.find((x) => x.author.id === id && onBehalfOf(x));
            const ob = m ? onBehalfOf(m) : null;
            return ob
              ? agentForPerson(ob.agentId, ob.person, { nameOf, known: (a) => data.kindOf(a) === "agent" })
              : undefined;
          }}
        />
        {note ? (
          <Text testID="conversation-note" style={st.noteLine}>
            {note}
          </Text>
        ) : null}
        {thread.kind === "thread" ? (
          <ThreadParent
            threadId={thread.parentThreadId}
            messageId={thread.parentMessageId}
            call={data.call as never}
            nameOf={nameOf}
            kindOf={data.kindOf}
            clock={data.clock()}
            count={thread.replyCount ?? all.length}
            decided={decisionOf(all)}
            writing={writingName}
            onOpen={
              thread.parentThreadId && thread.parentMessageId
                ? () => data.nav.openThread(thread.parentThreadId!, thread.parentMessageId!)
                : undefined
            }
          />
        ) : null}

        {liveView ? null : (
          <View testID="viewing-earlier" accessibilityRole="alert" style={st.earlierBar}>
            <Text style={st.earlierText}>Viewing earlier messages</Text>
            <TextButton
              label="Jump to latest"
              testID="viewing-earlier-latest"
              onPress={() => {
                setAround(null);
                setOlder([]);
                setFocusId(null);
                setShown(WINDOW);
                setJump((n) => n + 1);
                setAtEnd(true);
              }}
            />
          </View>
        )}
        <ChapterLayer
          call={data.call}
          threadId={thread.threadId}
          size={hasEarlier ? Math.max(all.length, CHAPTER_MIN + 1) : all.length}
          newest={win.rows[win.rows.length - 1]?.threadSeq ?? 0}
          focusSeq={activeId ? (all.find((m) => m.messageId === activeId)?.threadSeq ?? null) : null}
          jobs={{
            agentIds: thread.agents.map((a) => a.agentId),
            screens: data.screens,
            watch: isWorking || usedTerminal(timelineMessages),
            shared: sharedChat,
          }}
          rows={rows}
          own={ownSeq}
          clock={{ ...data.clock(), ...(sharedChat ? { zones } : {}) }}
        >
          {(laid) => (
            <View style={st.feedBox} onLayout={(e) => setGutter(gutterFits(e.nativeEvent.layout.width))}>
              <ChapterNow rows={laid.rows} report={setChapterNow} />
              <GutterContext.Provider value={gutter}>
                <Feed
                  key={jump}
                  followKey={timelineMessages.length}
                  {...(lastStream ? { store: lastStream } : {})}
                  {...(data.head ? { startAway: true } : {})}
                  endKey={sentOnPage}
                  testID="conversation-feed"
                  contentStyle={st.feedContent}
                  onAtEndChange={setAtEnd}
                >
                  {data.head ?? null}
                  <View style={st.col}>
                    {hasEarlier ? (
                      <View style={st.earlier}>
                        <TextButton
                          label="Show earlier messages"
                          testID="earlier-button"
                          onPress={() => {
                            if (win.hiddenLocal > 0) setShown((n) => n + WINDOW);
                            else {
                              const c = beforeCursor(all);
                              if (c !== null) setCursor(c);
                            }
                          }}
                        />
                      </View>
                    ) : null}
                    {items.length === 0 && !data.head && thread.kind !== "thread" ? (
                      <States kind="empty" icon="chat" title="Say something to start" />
                    ) : null}
                    {collect(laid.rows, (it, at) => {
                      const key = it.key;
                      if (it.kind === "chapter") return <ChapterHead key={key} row={it} onToggle={laid.flip} />;
                      const stream = it.kind === "other" ? data.streamOf(it.message.messageId) : undefined;
                      const sending = it.kind === "me" ? pendingState.get(it.message.messageId) : undefined;
                      const under =
                        it.kind === "me" || it.kind === "other" ? replies.get(it.message.messageId) : undefined;
                      const row = (
                        <MessageView
                          key={key}
                          item={it}
                          actions={rowActions}
                          meId={data.me.id}
                          stream={stream}
                          sending={sending}
                          below={
                            it.kind === "me"
                              ? `${notHereSig(it.message) ?? ""}${stillQ.includes(it.message.messageId) ? `|queued${stillQ.indexOf(it.message.messageId)}${q}` : ""}`
                              : undefined
                          }
                          answered={it.kind === "me" ? answered.has(it.message.messageId) : undefined}
                          mark={markOf(it, matches, activeId, finding)}
                          replies={under ? { s: under, clock: data.clock() } : undefined}
                        />
                      );
                      // always wrapped on the web, so a row that grows old keeps its state; only the style changes
                      const arrives = Platform.OS === "web" && newRow(key);
                      return Platform.OS === "web" ? (
                        <View
                          key={key}
                          style={at < laid.rows.length - OFFSCREEN_KEEP ? st.offscreen : undefined}
                          {...(arrives ? ({ dataSet: { arrive: "1" } } as object) : {})}
                        >
                          {row}
                        </View>
                      ) : (
                        row
                      );
                    })}
                    {laid.jobs}
                    {data.tail ?? null}
                  </View>
                </Feed>
              </GutterContext.Provider>
              <ChapterRail dots={laid.dots} onJump={laid.jump} />
            </View>
          )}
        </ChapterLayer>
        {/* in its own row under the list, at the right: it never sits over a line of text */}
        {atEnd || data.head ? null : (
          <Pressable
            testID="to-latest"
            accessibilityRole="button"
            accessibilityLabel="Jump to latest"
            onPress={() => {
              setJump((n) => n + 1);
              setAtEnd(true);
            }}
            style={st.toLatest}
          >
            <Glyph name="down" size={14} color="var(--ink-2)" />
            <Text style={st.toLatestText}>Jump to latest</Text>
          </Pressable>
        )}
        {data.live ? <SettleTurns turns={liveTurns} rows={win.rows} settle={data.live.settle} /> : null}
        {focusId !== null ? (
          <FocusLoader
            key={focusId}
            id={focusId}
            have={all.some((m) => m.messageId === focusId)}
            shownHas={win.rows.some((m) => m.messageId === focusId)}
            onWindow={(page) => setAround(page)}
            onWiden={() => setShown((n) => n + WINDOW)}
            onDone={() => setFocusId(null)}
          />
        ) : null}
        {activeId ? <ScrollToMessage key={`${activeId}:${matchAt}`} id={activeId} /> : null}
        {cursor !== null ? (
          <OlderPage
            key={cursor}
            before={cursor}
            onPage={(page) => {
              setOlder((cur) => mergePages(cur, page.messages));
              setOlderMore(page.hasMore);
              setShown((n) => n + WINDOW);
              setCursor(null);
            }}
          />
        ) : null}

        {data.waitingLine ?? null}
        {card ? (
          <CommandCard
            key={card.n}
            spec={card.spec}
            onClose={() => setCard(null)}
            onPressOutside={(t) => {
              if (!insideComposer(t)) setCard(null);
            }}
            notify={(text, back) =>
              speak(
                text,
                back
                  ? {
                      label: "Undo",
                      run: () => {
                        unsay();
                        back();
                      },
                    }
                  : undefined,
              )
            }
            onSettings={(ref) => {
              setCard(null);
              if (ref !== undefined && data.nav.openAiAccount) data.nav.openAiAccount(ref);
              else data.nav.openAiSetup?.();
            }}
            onConnect={() => {
              setCard(null);
              data.nav.openAiSetup?.();
            }}
          />
        ) : null}
        {rewindCard ? (
          <View testID="rewind-anchor" style={st.rewindAnchor} pointerEvents="box-none">
            <View style={st.rewindFloat} pointerEvents="box-none">
              <View style={st.rewindCard}>
                <Dialog
                  title="Go back to"
                  anchor="composer"
                  testID="rewind-dialog"
                  onClose={() => setRewindCard(null)}
                  onPressOutside={(t) => {
                    if (!insideComposer(t)) setRewindCard(null);
                  }}
                >
                  <RewindCard
                    key={rewindCard.n}
                    bare
                    threadId={thread.threadId}
                    onClose={() => setRewindCard(null)}
                    shared={peopleIn(thread) >= 2}
                    onDone={() => {
                      setRewindCard(null);
                      setRewinds([]);
                      setRewindStamp((n) => n + 1);
                    }}
                    {...(rewindCard.messageId !== undefined ? { messageId: rewindCard.messageId } : {})}
                  />
                </Dialog>
              </View>
            </View>
          </View>
        ) : null}
        {goesBack ? (
          <RewindWatch
            call={data.call}
            threadId={thread.threadId}
            stamp={rewindLines + rewindStamp}
            onRead={(next) => setRewinds((cur) => (JSON.stringify(cur) === JSON.stringify(next) ? cur : next))}
          />
        ) : null}
        <QueueWatch ids={queuedIdsNow} call={data.call} threadId={thread.threadId} onChange={setStillQueued} />
        <AsideList items={asides} onDismiss={(id) => setAsides((cur) => cur.filter((x) => x.id !== id))} />
        {lead && !closed ? <NoAiLine data={data} threadId={thread.threadId} agentId={lead.agentId} /> : null}
        {parked ? (
          <View testID="hop-parked" accessibilityLiveRegion="polite" style={st.lineBox}>
            <Text style={st.lineText}>{parkedLine(hopLimit)}</Text>
            <TextButton label="Continue" testID="hop-continue" onPress={() => commandEnv().send(CONTINUE_TEXT)} />
          </View>
        ) : null}
        {outsideOffline && !closed ? (
          <Text testID="outside-offline" style={st.outsideOffline}>
            {outsideOffline}
          </Text>
        ) : null}
        {closed ? (
          <View testID="conversation-closed" style={st.closed}>
            <Text style={st.lineText}>This thread is closed.</Text>
            <TextButton
              label="Reopen"
              onPress={() =>
                void data.call("threads.reopen", { threadId: thread.threadId }).catch(fail("Could not reopen."))
              }
              testID="reopen"
            />
          </View>
        ) : (
          <View style={st.composerBox}>
            <View testID="typing-row" accessibilityLiveRegion="polite" style={st.typingRow}>
              {presenceLine(typingNames, []) !== "" ? (
                <Text testID="typing-line" style={st.typingText}>
                  {presenceLine(typingNames, [])}
                </Text>
              ) : null}
            </View>
            {island.list.length > 0 ? (
              <QuestionIsland
                list={island.list}
                index={island.index}
                nameOf={nameOf}
                onStep={(d) =>
                  setIslandAt(island.list[(island.index + d + island.list.length) % island.list.length]!.id)
                }
                onAnswer={(q, a) => {
                  void act.answerBlock(data, q.id, a).catch(fail("Could not send the answer."));
                }}
                onDismiss={(q) => setPutAway((cur) => new Set([...cur, q.id]))}
                onPeople={(x, y) => peopleMenu(x, y)}
              />
            ) : null}
            <LiveSubagents
              me={data.me.id}
              turns={liveTurns}
              activityOf={data.activityOf ? (id) => data.activityOf!(id) : undefined}
            />
            {(() => {
              // while an agent's engine has subagents of its own at work, they are on screen here (no reply carries them yet); when the reply lands, the same rows sit under it
              const shown = new Set(timelineMessages.flatMap((m) => subagentIdsOf(m.blocks)));
              const subs = liveSubagents(crew?.status ?? null, shown);
              if (!crew || subs.length === 0) return null;
              return (
                <View testID="subagents-live" style={st.subagentsLive}>
                  <CrewBlock
                    members={subs}
                    totals={totalsOf(subs)}
                    selectedId={crew.selected}
                    onPeek={(x) => crew.show(x.id)}
                    onOpenPane={() => crew.show(null)}
                  />
                </View>
              );
            })()}
            {(() => {
              // the island: amber when a helper waits for a person; otherwise "Thinking" or "Writing" for ANY agent at work, lead or helper; never while a question is open (the question's own island is there)
              if (longChat) return null;
              const needs = crew?.status ? crewCounts(crew.status.totals).needsYou : 0;
              if (crew?.status && needs > 0) return <CrewIsland status={crew.status} onPress={() => crew.show(null)} />;
              if (openQs.length > 0) return null;
              // helpers or jobs work on after the reply ended and nobody is writing: one live line says so, with Stop (never a bare "Thinking")
              if (crew?.status && working.length === 0 && crew.status.totals.working > 0)
                return (
                  <BackgroundLine
                    status={crew.status}
                    onOpen={() => crew.show(null)}
                    onStop={() => {
                      void Promise.resolve(crew.call?.("engine.helpers.stop_all", { threadId: crew.threadId })).then(
                        crew.refresh,
                        fail("Could not stop them."),
                      );
                    }}
                  />
                );
              const helpersAtWork = (crew?.status?.members ?? []).filter((m) => m.state === "working");
              const faces = [
                ...working.map((id) => ({ id, name: nameOf(id), seed: id })),
                ...helpersAtWork
                  .filter((m) => !working.includes(m.id))
                  .map((m) => ({ id: m.id, name: crewNameOf(m), seed: faceSeed(m) })),
              ];
              if (faces.length === 0) return null;
              return (
                <WorkIsland
                  store={
                    (lastLive ? data.activityOf?.(lastLive.messageId) : undefined) ??
                    (() => {
                      const at = [...timelineMessages]
                        .reverse()
                        .find((m) => m.author.kind === "agent" && m.blocks.some((b) => b.state === "live"));
                      return at
                        ? blocksActivity(at.messageId, at.blocks.filter((b) => b.state === "live").length)
                        : undefined;
                    })()
                  }
                  stream={lastStream}
                  held={heldForYou}
                  faces={faces}
                  onPress={() => (crew ? crew.show(null) : undefined)}
                />
              );
            })()}
            {personMention
              ? (() => {
                  // one strip on top of the composer: who is not here, Add (they read from now on), and a caret for the other ways
                  const first = nameOf(personMention.id).split(" ")[0] ?? "";
                  const addIt = (fromStart: boolean): void =>
                    void act
                      .addPerson(data, personMention.id, fromStart)
                      .then(() => say(`${first} was added. This is now a group chat.`), fail("Could not add them."));
                  return (
                    <NotInChatBar
                      place="composer"
                      testID="channel-offer"
                      textTestID="channel-offer-text"
                      addTestID="channel-add"
                      text={`${first} is not in this chat.`}
                      add={{ label: "Add", onPress: () => addIt(false) }}
                      extra={
                        <IconButton
                          icon="chevd"
                          label="Other ways to add"
                          size={24}
                          testID="channel-add-menu"
                          onPress={(x, y) =>
                            menu.show(
                              [
                                { label: "Add, from now on", checked: true, onSelect: () => addIt(false) },
                                { label: "Add, with earlier messages", onSelect: () => addIt(true) },
                              ],
                              x,
                              y,
                              "other",
                              { label: `Add ${first}` },
                            )
                          }
                        />
                      }
                    />
                  );
                })()
              : null}
            {thread.kind === "thread" && thread.parentThreadId ? (
              <View testID="also-to-chat-row" style={st.alsoRow}>
                <AlsoToChat on={alsoOn} onChange={setAlso} />
              </View>
            ) : null}
            <Composer
              key={`composer-${seed.n}`}
              {...(seed.value !== "" ? { value: seed.value } : {})}
              testID="composer"
              whoWillAnswer={whoLine(thread, nameOf)}
              placeholder={
                data.placeholder ?? frame?.placeholder() ?? placeholderFor(thread, nameOf, isWorking, canSteer)
              }
              working={isWorking}
              {...(place.chip ? { runsChip: place.chip } : {})}
              agents={composerAgents}
              mode={mode}
              onMode={chooseChatMode}
              suggest={composerSuggest(data)}
              preview={(item) => previewOf(data, item)}
              openPanelAt={panelAt}
              talkAt={talkAt}
              onTalkUnavailable={() => say("Talking needs a microphone, and this view has none")}
              renderPanel={(agent, close, narrowPanel) => (
                <ChatBrain
                  data={data}
                  thread={thread}
                  agent={agent}
                  accounts={accounts}
                  mode={mode}
                  onMode={chooseChatMode}
                  close={close}
                  narrow={narrowPanel}
                  say={say}
                  {...(place.runs ? { runs: place.runs } : {})}
                  onCompact={(keep, always) =>
                    void compactChat(data, keep, always, agent.id).then((line) => {
                      if (line === null) say(keep ? `Compacted, keeping ${keep}` : "Compacted");
                    }, fail("Could not compact."))
                  }
                />
              )}
              onAddPeople={() => add.open({ threadId: thread.threadId })}
              {...(lead ? { lead: nameOf(lead.agentId) } : {})}
              members={thread.members.filter((p) => p.kind === "person").map((p) => nameOf(p.id))}
              listening={collect(
                thread.agents.filter((a) => a.mode === "listen"),
                (a) => nameOf(a.agentId),
              )}
              lists={lists}
              agentChat={thread.kind !== "channel"}
              onChange={(t) => {
                typedRef.current = t;
                setTyped(t);
                if (t.trim() !== "") data.typingLive?.say(data.threadId); // tells the others who may read this chat, at most every 2 seconds
              }}
              onCommand={(name) => void runSlash(`/${name}`, commandEnv())}
              onSubmit={(p) => submit(p, "queue")}
              onInterrupt={(p) => submit(p, "interrupt")}
              onStop={(at) => {
                // two or more working: one stop per face and Stop everyone, where it was pressed (agents run together, e-parallel)
                if (working.length > 1 && at) return stopMenu(at.x, at.y - ((working.length + 1) * 34 + 24));
                void (working.length > 1 ? act.stopAll(data) : act.stopAgent(data, working[0])).catch(
                  fail("Could not stop it."),
                );
              }}
            />
          </View>
        )}
        {picker ? (
          <ReactionPicker
            x={picker.x}
            y={picker.y}
            onPick={(e) => {
              actions.react(picker.id, e, false);
              setPicker(null);
            }}
            onClose={() => setPicker(null)}
          />
        ) : null}
        {menu.element}
        {add.element}
        {deleting !== null ? (
          <DeleteAsk
            onClose={() => setDeleting(null)}
            onDelete={() => {
              const id = deleting;
              setDeleting(null);
              void act.deleteMessage(data, id).catch(fail("Could not delete it."));
            }}
          />
        ) : null}
        {renamingChat ? (
          <TextAsk
            title="Rename chat"
            label="Name"
            action="Rename"
            initial={thread.title ?? ""}
            onClose={() => setRenamingChat(false)}
            onDone={(name) => {
              setRenamingChat(false);
              void menuApi
                .renameThread(data.threadId, name.trim())
                .then(() => say("Renamed."), fail("Could not rename."));
            }}
          />
        ) : null}
      </View>
    </DropRoute>
  );
}

const ROUTE_STYLE = { flex: 1, minHeight: 0 };

/** Tells the head which chapter the chat is in now (the heading row marked current); draws nothing. */
function ChapterNow({ rows, report }: { rows: readonly unknown[]; report(title: string): void }): null {
  const now = (rows as { kind?: string; current?: boolean; title?: string }[]).find(
    (r) => r.kind === "chapter" && r.current === true,
  );
  const title = now?.title ?? "";
  useEffect(() => {
    report(title);
  }, [title, report]);
  return null;
}

/**
 * Brings a message the page does not hold into it: reads the window around it, widens the page until the row is mounted, leaves it marked for a few seconds, then lets go.
 * A message that cannot be read (deleted, or not the person's) ends quietly.
 */
function FocusLoader({
  id,
  have,
  shownHas,
  onWindow,
  onWiden,
  onDone,
}: {
  id: string;
  have: boolean;
  shownHas: boolean;
  onWindow: (page: Message[]) => void;
  onWiden: () => void;
  onDone: () => void;
}): null {
  const data = useConversationData();
  const asked = useRef(false);
  const cb = useRef({ onWindow, onWiden, onDone });
  cb.current = { onWindow, onWiden, onDone };
  useEffect(() => {
    if (have || asked.current) return;
    asked.current = true;
    void windowAround(data, id).then(
      (page) => {
        if (page === null) cb.current.onDone();
        else cb.current.onWindow(page);
      },
      () => cb.current.onDone(),
    );
  }, [data, id, have]);
  useEffect(() => {
    if (have && !shownHas) cb.current.onWiden();
  }, [have, shownHas]);
  useEffect(() => {
    if (!have || !shownHas) return undefined;
    const t = setTimeout(() => cb.current.onDone(), 6000);
    return () => clearTimeout(t);
  }, [have, shownHas]);
  return null;
}

/** Brings the match the person is on into view. A web page scrolls its element; a phone's list follows its own rules. */
/** A reply whose saved message is now in the list: its row has the words, so the live stream behind it can go. */
function SettleTurns({
  turns,
  rows,
  settle,
}: {
  turns: readonly { messageId?: string | null | undefined }[];
  rows: readonly Message[];
  settle: (messageId: string) => void;
}): null {
  useEffect(() => {
    const have = new Set(rows.map((m) => m.messageId));
    for (const t of turns) if (t.messageId && have.has(t.messageId)) settle(t.messageId);
  }, [turns, rows, settle]);
  return null;
}

/** Brings the match the person is on into view. A web page scrolls its element; a phone's list follows its own rules. */
function ScrollToMessage({ id }: { id: string }): null {
  useEffect(() => {
    if (Platform.OS !== "web") return;
    const doc = (
      globalThis as unknown as {
        document?: {
          querySelector(s: string): { scrollIntoView?: (o: object) => void; dispatchEvent?: (e: Event) => void } | null;
        };
      }
    ).document;
    const row = doc?.querySelector(`[data-testid="msg-${id}"]`);
    // the person asked to go here: without this the feed takes the move for its own and goes back to the end
    row?.dispatchEvent?.(new Event("vyre-restore", { bubbles: true }));
    row?.scrollIntoView?.({ block: "center" });
  }, [id]);
  return null;
}

const markOf = (
  it: { kind: string; message?: { messageId: string } },
  matches: readonly string[],
  active: string | undefined,
  finding = true,
): "match" | "active" | "selected" | undefined => {
  const id = it.message?.messageId;
  if (id === undefined || !matches.includes(id)) return undefined;
  // not a find: the message a thread, a link or a result went back to, in the app's subtle selected tint
  if (!finding) return "selected";
  return id === active ? "active" : "match";
};

/** One page of older messages from the kept copy, read as a live query so it paints from the device and fills in as more arrives. */
function OlderPage({ before, onPage }: { before: number; onPage: (page: MessagesOut) => void }): ReactElement | null {
  const data = useConversationData();
  const q = useScreenQuery<MessagesOut>(CONVERSATION_SCREEN, "messages", { threadId: data.threadId, before });
  const done = useRef(false);
  useEffect(() => {
    if (q.status !== "loading" && !done.current) {
      done.current = true;
      onPage(q.data);
    }
  }, [q, onPage]);
  return null;
}

const st = StyleSheet.create({
  // the "Go back to" card is anchored like the Command card: no height in the layout, floating up over the foot of the chat, exactly the composer's width
  rewindAnchor: { height: 0, position: "relative", zIndex: 31, overflow: "visible" },
  rewindFloat: { position: "absolute", left: 0, right: 0, bottom: 6, alignItems: "center", paddingHorizontal: 24 },
  rewindCard: { width: "100%", maxWidth: COLUMN },
  /** "Also post to the chat" sits above a thread's composer, as the prototype draws it, so the composer's own bar keeps its room in a narrow pane. */
  alsoRow: { marginLeft: -4, marginBottom: 8 },
  outsideOffline: {
    paddingHorizontal: 16,
    paddingBottom: 6,
    fontSize: 12.5,
    lineHeight: 17,
    color: "var(--ink-3)" as string,
    textAlign: "center",
  },
  root: { flex: 1, minHeight: 0, backgroundColor: "var(--win)" as string },
  head: { minHeight: 48, flexDirection: "row", alignItems: "center", gap: 8, paddingLeft: 20, paddingRight: 10 },
  chapterNow: { flexShrink: 1, minWidth: 0, maxWidth: 260, fontSize: 12.5, color: "var(--ink-3)" as string },
  title: { flexShrink: 1, minWidth: 40, maxWidth: 320, fontSize: 14, fontWeight: "600", color: "var(--ink)" as string },
  titleBtn: {
    flexShrink: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: RADIUS,
    paddingHorizontal: 6,
    paddingVertical: 2,
    marginLeft: -6,
  },
  titleOver: { backgroundColor: "var(--hover)" as string },
  rename: {
    width: 320,
    maxWidth: "60%",
    height: 28,
    borderRadius: RADIUS,
    paddingHorizontal: 6,
    marginLeft: -6,
    fontSize: 14,
    fontWeight: "600",
    color: "var(--ink)" as string,
    backgroundColor: "var(--field)" as string,
    outlineStyle: "none",
    outlineWidth: 0,
  } as object,
  find: {
    height: 40,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: "var(--line)" as string,
  },
  findInput: {
    flex: 1,
    minWidth: 0,
    height: 28,
    fontSize: 13.5,
    color: "var(--ink)" as string,
    outlineStyle: "none",
    outlineWidth: 0,
  } as object,
  liveText: { fontSize: 12, color: "var(--ink-2)" as string },
  meta: { fontSize: 12, color: "var(--ink-3)" as string },
  earlierBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    minHeight: 34,
    backgroundColor: "var(--side)" as string,
    borderBottomWidth: 1,
    borderBottomColor: "var(--line)" as string,
  },
  earlierText: { fontSize: 12.5, color: "var(--ink-2)" as string },
  noteLine: { paddingHorizontal: 16, paddingTop: 6, fontSize: 12, color: "var(--ink-3)" as string },
  feedBox: { flex: 1, minHeight: 0 },
  feedContent: { alignItems: "center", paddingHorizontal: 24, paddingTop: 12, paddingBottom: 18 },
  col: { width: "100%", maxWidth: COLUMN, paddingTop: 6 },
  // an older row the browser may skip drawing and laying out while it is off screen; it keeps the size it last had, so the scroll bar and the scroll position do not move
  offscreen: { contentVisibility: "auto", containIntrinsicSize: "auto 88px" } as object,
  earlier: { alignItems: "center", paddingVertical: 10 },
  toLatest: {
    alignSelf: "flex-end",
    marginRight: 16,
    marginVertical: 4,
    height: 28,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    borderRadius: RADIUS,
    borderWidth: 1,
    borderColor: "var(--line-2)" as string,
    backgroundColor: "var(--win)" as string,
  },
  toLatestText: { fontSize: 12.5, color: "var(--ink-2)" as string },
  lineBox: {
    paddingHorizontal: 24,
    paddingVertical: 4,
    flexDirection: "row",
    flexWrap: "wrap",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  lineText: { fontSize: 12.5, color: "var(--ink-2)" as string },
  /** A quiet line: muted ink, no underline. */
  quietLine: { color: "var(--ink-3)" as string },
  closed: {
    minHeight: 48,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 10,
    borderTopWidth: 1,
    borderTopColor: "var(--line)" as string,
    backgroundColor: "var(--side)" as string,
  },
  typingRow: { height: 20, justifyContent: "center", paddingLeft: 6 },
  typingText: { fontSize: 12, color: "var(--ink-3)" as string },
  subagentsLive: { alignSelf: "stretch", maxHeight: 220, overflow: "scroll" },
  composerBox: { alignSelf: "center", width: "100%", maxWidth: COLUMN + 48, paddingHorizontal: 24, paddingBottom: 16 },
});

/** Hands the conversation's header controls to the frame it is drawn in, and takes them back when it leaves. Its own component, so its hooks run on every render of the conversation, loaded or not. */
function FrameFeed({ frame, feed }: { frame: FrameStore | null | undefined; feed: FrameControls | null }): null {
  useEffect(() => {
    if (frame && feed) frame.set(feed);
  });
  useEffect(() => () => frame?.set(null), [frame]);
  return null;
}

/** The not-in-chat lines this person put away in this chat, on this device. */
function readDismissed(key: string): ReadonlySet<string> {
  try {
    const raw = globalThis.localStorage?.getItem(key);
    return new Set(raw ? (JSON.parse(raw) as string[]) : []);
  } catch {
    return new Set();
  }
}
function writeDismissed(key: string, ids: ReadonlySet<string>): void {
  try {
    globalThis.localStorage?.setItem(key, JSON.stringify([...ids].slice(-200)));
  } catch {
    /* a private window keeps it for this visit only */
  }
}
/** Why an Add did not happen, in plain words; the line stays and says it. */
function addFailedWords(e: unknown): string {
  const code = (e as { code?: string } | null)?.code ?? "";
  if (code.startsWith("permission.")) return "You cannot add people to this chat. Ask someone who manages it.";
  const msg =
    e instanceof Error && e.message.length > 0 && e.message.length < 140
      ? e.message.replace(/\.$/, "")
      : "That did not work";
  return `Could not add them: ${msg}. Try again.`;
}
