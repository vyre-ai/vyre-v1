// Inbox in the shell (spec 3.3): the sidebar (inboxes, numbers, channels, calendars) on the left; in the middle the contact list, a contact's conversation once one is opened, or the
// Calendar or the Meetings tab when the sidebar asks for it. The Inbox's own UI state (view, scope, filters, selection) is one reducer shared by the sidebar and the list. Before the Space's runtime
// exists the place draws its loading frame. Inbox is off the rail until something flows in; a saved tab or a link that still opens it with nothing connected shows the connect
// tiles of Settings > Email and calendar instead of an empty Inbox.
import { isPhoneWidth } from "../../../../../ui/src/SidePane/layout.ts";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useOnLink, useOpenedId, useOwnReport, usePlaceHash } from "../hash/context.tsx";
import { inboxViewsLinked } from "./inbox-links.ts";
import { NotFound } from "../hash/NotFound.tsx";
import { useMissing } from "../hash/useMissing.ts";
import type { ReactElement, ReactNode } from "react";
import { Pressable, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import type { PhoneDeviceLike } from "../../../../../ui/src/Softphone/index.tsx";
import { Calendar } from "../../places/inbox/calendar/Calendar.tsx";
import { ContactList, ListLoading } from "../../places/inbox/contactlist/ContactList.tsx";
import { CallConversation } from "../../places/inbox/callpane/index.ts";
import type { OpenTask } from "../../places/inbox/callpane/index.ts";
import { getAsk } from "../../places/inbox/contacttab/ask.ts";
import { InboxUnmatched } from "../../places/inbox/unmatched/index.ts";
import { MeetingsTab } from "../../places/inbox/meetings/index.ts";
import { RepliesPage } from "../../places/chats/mounts/RepliesPage.tsx";
import { ConnectChannel } from "../../places/inbox/connect/index.ts";
import { InboxDataProvider, useCanSend } from "../../places/inbox/sidebar/data.tsx";
import type { InboxData } from "../../places/inbox/sidebar/data.tsx";
import { InboxSidebar, SidebarLoading } from "../../places/inbox/sidebar/InboxSidebar.tsx";
import { scopeOfArgs } from "../../places/inbox/sidebar/model.ts";
import { InboxStateProvider, useInboxState } from "../../places/inbox/sidebar/state.tsx";
import { MobileBackContext } from "../../mobile/shell/back.ts";
import { InboxPhoneDock } from "../../places/inbox/softphone/phone.tsx";
import { CallTitlePill } from "../../places/inbox/softphone/pill.tsx";
import { inboxData } from "./inbox-data.ts";
import { useInboxSources } from "../rail/inbox-sources.ts";
import { capLive } from "./records-live.ts";
import { ResizableColumn } from "../../../../../ui/src/SidePane/resize.tsx";
import { openAskPane } from "../ask/pane.ts";
import { SIDEBAR_DEFAULT, SidebarContent, useInSidebarSlot } from "../sidebar/index.ts";
import { useOptionalShellRuntime } from "./runtime.tsx";
import type { ShellRuntime } from "./runtime.tsx";

export { inboxData } from "./inbox-data.ts";

/** The optional global phone shares Inbox's already-lazy production chunk. */
export function InboxPhoneShell({
  device,
  data,
  children,
}: {
  device: PhoneDeviceLike;
  data: InboxData;
  children: ReactNode;
}): ReactElement {
  return (
    <InboxDataProvider value={data}>
      <InboxPhoneDock device={device}>{children}</InboxPhoneDock>
    </InboxDataProvider>
  );
}

export { CallTitlePill as InboxCallTitlePill };

export const SIDEBAR_W = SIDEBAR_DEFAULT;

export function InboxLoading(): ReactElement {
  return (
    <View testID="inbox-place-loading" accessibilityLabel="Loading" style={st.row}>
      <View style={st.side}>
        <SidebarLoading />
      </View>
      <View style={st.main}>
        <ListLoading />
      </View>
    </View>
  );
}

/** The people the Calendar can shade as busy and add to an event: the Space's people. calendar.availability takes a member id where it takes an address, so the id is what the menu keys on. */
export function calendarTeam(
  people: readonly { id: string; name: string; kind: string }[],
): { email: string; name: string }[] {
  return people.filter((p) => p.kind === "person").map((p) => ({ email: p.id, name: p.name }));
}

/** The person's open tasks for the Call tab ("Open tasks"). */
function useOpenTasks(rt: ShellRuntime): readonly OpenTask[] {
  const q = useMemo(
    () =>
      capLive<{ tasks: Array<{ title: string; due?: number }> }>(rt, "tasks.list", {
        scope: "mine",
        states: ["todo", "doing"],
        limit: 5,
      }),
    [rt],
  );
  const s = useSyncExternalStore(q.subscribe, q.getSnapshot, q.getSnapshot);
  return useMemo(
    () =>
      s.status === "ready"
        ? s.data.tasks.map((t) => ({
            title: t.title,
            ...(t.due ? { due: new Date(t.due).toLocaleDateString(undefined, { weekday: "short" }) } : {}),
          }))
        : [],
    [s],
  );
}

function Main({ rt, openId, close }: { rt: ShellRuntime; openId: string | null; close: () => void }): ReactElement {
  // Ask in a conversation opens the Ask pane beside it, about the contact (one Ask per contact, the same one Records continues) or, before it is matched, the conversation
  const askInbox = (contactId?: string, about?: { conversationId: string; title: string }): void => {
    const thing = contactId
      ? { kind: "record", id: contactId, ...(about?.title ? { title: about.title } : {}) }
      : about && about.conversationId !== ""
        ? { kind: "conversation", id: about.conversationId, ...(about.title ? { title: about.title } : {}) }
        : null;
    openAskPane(
      {
        thing,
        context: { actions: ["summarise the conversation", "draft a reply for the person to send", "find the record"] },
      },
      "inbox",
    );
  };
  const missing = useMissing(rt.screens, "inbox.contact-tab", "thread", openId ? { conversationId: openId } : null);
  const { state, dispatch } = useInboxState();
  const { target, opened } = usePlaceHash();
  const people = useSyncExternalStore(rt.principals.subscribe, rt.principals.getSnapshot, rt.principals.getSnapshot);
  const team = useMemo(() => calendarTeam(people.status === "ready" ? people.data : []), [people]);
  const tasks = useOpenTasks(rt);
  // a link to a meeting (subject meeting, or the Meetings screen) opens the Meetings tab, with that meeting's close-out when it names one
  const meetingHash =
    target.subject?.type === "meeting"
      ? target.subject.id
      : target.screen === "meetings.closeout"
        ? (target.args["meetingId"] ?? "")
        : null;
  // a link to an event (vyre://event/<id>, Copy Link in the event pane) opens the Calendar with that event in its pane
  const eventHash = target.subject?.type === "event" ? target.subject.id : null;
  // Choosing another inbox, view, filter or the Calendar in the sidebar leaves the open conversation and shows the list again.
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    close();
    if (
      (target.screen === "inbox.unmatched" && state.main !== "unmatched") ||
      (state.main !== "meetings" && meetingHash !== null) ||
      (state.main !== "calendar" && eventHash !== null)
    )
      opened({});
  }, [state.scope, state.view, state.main, state.channels, state.inboxes, state.needsMatch]); // eslint-disable-line react-hooks/exhaustive-deps -- close and the hash are read when the sidebar changes, not the other way round
  // the connect choice is for an Inbox with nothing connected: once a channel can send (the person came back from the connect flow) the list takes over
  const canSend = useCanSend();
  useEffect(() => {
    if (state.main === "connect" && canSend === true) dispatch({ type: "scope", scope: { kind: "all" } });
  }, [state.main, canSend]); // eslint-disable-line react-hooks/exhaustive-deps -- dispatch is stable
  if (state.main === "connect") return <ConnectChannel />;
  if (state.main === "calendar") {
    return (
      <Calendar
        me={rt.me.id}
        team={team}
        {...(eventHash ? { initial: { openId: eventHash } } : {})}
        onOpenEvent={(id) => {
          if (id !== eventHash) opened({ subject: { type: "event", id } });
        }}
        onCloseEvent={() => {
          if (eventHash) opened({});
        }}
        onOpenRecord={(id) => rt.open({ subject: { type: "record", id } })}
        onOpenFile={(id) => rt.open({ subject: { type: "file", id } })}
        onOpenConversation={(contactId) => {
          dispatch({ type: "scope", scope: { kind: "all" } });
          opened({ args: { contactId } });
        }}
        onJoin={(url) => rt.openUrl(url)}
        onOpenUrl={(url) => rt.openUrl(url)}
        onOpenMeeting={(id) => {
          dispatch({ type: "meetings" });
          opened({ subject: { type: "meeting", id } });
        }}
        onAsk={(e) => {
          openAskPane(
            {
              thing: { kind: "event", id: e.id, title: e.title },
              context: {
                actions: [
                  "who is coming and what they want",
                  "what was agreed last time",
                  "draft an agenda",
                  "move or reschedule it",
                ],
              },
            },
            "inbox",
          );
        }}
      />
    );
  }
  if (state.main === "replies") {
    return (
      <RepliesPage
        rt={rt}
        nameOf={(id) =>
          id === rt.me.id
            ? rt.me.name
            : ((people.status === "ready" ? people.data.find((p) => p.id === id)?.name : undefined) ?? "Someone")
        }
        openChat={(t, how) => {
          const chat = t.parentThreadId ?? t.threadId;
          if (how === "chat") rt.open({ screen: "chats.conversation", args: { threadId: chat } });
          else
            rt.open({
              screen: "chats.conversation",
              args: { threadId: chat, side: t.threadId, ...(t.parentMessageId ? { m: t.parentMessageId } : {}) },
            });
        }}
      />
    );
  }
  if (state.main === "meetings") {
    const persons =
      people.status === "ready"
        ? people.data.filter((p) => p.kind === "person").map((p) => ({ id: p.id, name: p.name }))
        : [];
    return (
      <MeetingsTab
        openId={meetingHash || null}
        team={persons}
        nameOf={(id) => (id === rt.me.id ? rt.me.name : (persons.find((p) => p.id === id)?.name ?? "Someone"))}
        onOpen={(id) => opened({ subject: { type: "meeting", id } })}
        onBack={() => opened({})}
        nav={{
          openSubject: (sub) => rt.open({ subject: sub }),
          openContact: (contactId) => {
            dispatch({ type: "scope", scope: { kind: "all" } });
            opened({ args: { contactId } });
          },
          openCalendar: () => dispatch({ type: "calendar" }),
        }}
      />
    );
  }
  // Match to a record (the list's menu and its row) opens the Unmatched screen: every sender or caller with no record, and the Match menu on each
  if (state.main === "unmatched" && !openId) {
    return (
      <InboxUnmatched
        onShowAll={() => {
          dispatch({ type: "showAll" });
          opened({});
        }}
        onSearchRecords={(who) => rt.open({ screen: "shell.cmdk", args: { q: who.displayName || who.address } })}
      />
    );
  }
  // "Ask for these" from a record: the person's conversation opens by contact (it may not exist yet) with the message drafted
  const askContact = !openId ? target.args["contactId"] : undefined;
  if (askContact)
    return (
      <CallConversation
        key={`ask:${target.args["ask"] ?? askContact}`}
        conversationId=""
        contactId={askContact}
        {...(getAsk(target.args["ask"]) ? { ask: getAsk(target.args["ask"])! } : {})}
        tasks={tasks}
        onOpenRecord={(contactId, recordId) => rt.open({ subject: { type: "record", id: recordId ?? contactId } })}
        onAsk={askInbox}
      />
    );
  if (openId && missing) return <NotFound what="conversation" />;
  // the conversation with the call bar and, after a call, the ended strip when the phone is on this contact
  if (openId)
    return (
      <CallConversation
        key={openId}
        conversationId={openId}
        {...(target.args["threadId"] ? { threadId: target.args["threadId"] } : {})}
        tasks={tasks}
        onOpenRecord={(contactId, recordId) => rt.open({ subject: { type: "record", id: recordId ?? contactId } })}
        onAsk={askInbox}
      />
    );
  return <ContactList />;
}

/** The view a link in the address opens, for the state's first value: the Replies list, a meeting (Meetings) or an event (Calendar). The first frame then already draws it, with no list of inboxes for a frame on a phone. */
function linkMain(target: { screen?: string | undefined; subject?: { type: string; id: string } | undefined }): {
  main?: "replies" | "meetings" | "calendar" | "unmatched";
} {
  if (target.screen === "inbox.replies") return { main: "replies" };
  if (target.screen === "inbox.unmatched") return { main: "unmatched" };
  if (target.subject?.type === "meeting" || target.screen === "meetings.closeout") return { main: "meetings" };
  if (target.subject?.type === "event") return { main: "calendar" };
  return {};
}

/**
 * What a link in the address does to the Inbox's view: a meeting opens the Meetings tab, the Replies list opens Replies, an event opens the Calendar. It lives in the frame, which is mounted for as long
 * as the Inbox is. It used to sit in the middle pane, which a phone draws only after a sidebar row is tapped: the link was then applied at that tap, and took it away ("By contact" ended on Replies).
 */
function useInboxLinks(): void {
  const { state, dispatch } = useInboxState();
  // the Inbox's own report of the view it shows coming back is not a link: the person may have moved to another view since
  const ownReport = useOwnReport();
  const { target } = usePlaceHash();
  const meetingHash =
    target.subject?.type === "meeting"
      ? target.subject.id
      : target.screen === "meetings.closeout"
        ? (target.args["meetingId"] ?? "")
        : null;
  useEffect(() => {
    if (ownReport()) return;
    if (meetingHash !== null && state.main !== "meetings") dispatch({ type: "meetings" });
  }, [meetingHash]); // eslint-disable-line react-hooks/exhaustive-deps -- only a new link moves the tab
  // a link to the Replies list (the old Threads page redirects here) opens it
  const repliesHash = target.screen === "inbox.replies";
  useEffect(() => {
    if (ownReport()) return;
    if (repliesHash && state.main !== "replies") dispatch({ type: "replies" });
  }, [repliesHash]); // eslint-disable-line react-hooks/exhaustive-deps -- only a new link moves the view
  // the Unmatched list (a conversation's Match button opens it): the link moves the view once; a row tapped afterwards leaves it, and the address's old words do not bring it back
  const unmatchedLink = target.screen === "inbox.unmatched" ? `${target.args["conversationId"] ?? ""}` : null;
  useEffect(() => {
    if (ownReport()) return;
    if (unmatchedLink !== null && state.main !== "unmatched") dispatch({ type: "unmatched" });
  }, [unmatchedLink]); // eslint-disable-line react-hooks/exhaustive-deps -- only a new link moves the view
  const eventHash = target.subject?.type === "event" ? target.subject.id : null;
  useEffect(() => {
    if (ownReport()) return;
    if (eventHash !== null && state.main !== "calendar") dispatch({ type: "calendar" });
  }, [eventHash]); // eslint-disable-line react-hooks/exhaustive-deps -- only a new link moves the view
  // a link back to the same meeting, Replies, Unmatched list or event the person moved off (the address is the same words as before, so the effects above do not run) moves the view again
  useOnLink(() => {
    for (const main of inboxViewsLinked({ meetingHash, repliesHash, unmatchedLink, eventHash })) {
      if (state.main !== main) dispatch({ type: main });
    }
  });
}

/** The sidebar and the middle side by side; on a phone one at a time: the list of inboxes first, then what a row opened, with a way back. */
function InboxFrame({
  rt,
  openId,
  close,
}: {
  rt: ShellRuntime;
  openId: string | null;
  close: () => void;
}): ReactElement {
  const winW = useWindowDimensions().width;
  const phone = isPhoneWidth(winW);
  const inSlot = useInSidebarSlot();
  const { state } = useInboxState();
  const { target } = usePlaceHash();
  useInboxLinks();
  // a link that opens a view (Replies) is already in the state at the first frame, so a phone draws it at once instead of the list of inboxes for a frame first
  const [entered, setEntered] = useState(state.main !== "list");
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setEntered(true);
  }, [state.scope, state.view, state.main]);
  if (!phone) {
    return (
      <View testID="inbox-place" style={st.row}>
        {inSlot ? (
          // the list is drawn in the shell's one sidebar column: the same place and width as every other place's list (team/v1/TABS-2026-11-15.md)
          <SidebarContent title="Inbox" noSearch>
            {() => (
              <View style={st.sideSlot} testID="inbox-sidebar-col">
                <InboxSidebar />
              </View>
            )}
          </SidebarContent>
        ) : (
          <ResizableColumn
            paneKey="place-sidebar"
            defaultWidth={SIDEBAR_DEFAULT}
            grow="right"
            min={200}
            maxFraction={0.5}
            maxWidth={380}
            style={st.sideCol}
            testID="inbox-sidebar-col"
          >
            <InboxSidebar />
          </ResizableColumn>
        )}
        <View style={st.main}>
          <Main rt={rt} openId={openId} close={close} />
        </View>
      </View>
    );
  }
  const inMain = entered || (openId !== null && openId !== "") || !!target.args["contactId"];
  return (
    <View testID="inbox-place" style={st.row}>
      {inMain ? (
        <View style={st.main}>
          {/* an open conversation carries the Back in its own contact header (one header); the list behind a view keeps the chip */}
          {openId ? null : (
            <Pressable
              accessibilityRole="button"
              testID="phone-back-to-inboxes"
              onPress={() => {
                setEntered(false);
                close();
              }}
              style={st.backChip}
            >
              <Text style={st.backText}>{"\u2039 Inbox"}</Text>
            </Pressable>
          )}
          <MobileBackContext.Provider
            value={
              openId
                ? () => {
                    setEntered(false);
                    close();
                  }
                : null
            }
          >
            <Main rt={rt} openId={openId} close={close} />
          </MobileBackContext.Provider>
        </View>
      ) : (
        <View style={st.main}>
          <InboxSidebar />
        </View>
      )}
    </View>
  );
}

function InboxView({ rt }: { rt: ShellRuntime }): ReactElement {
  const { opened } = usePlaceHash();
  const hashed = useOpenedId(["conversation", "call"], ["conversationId"]);
  const [picked, setOpenId] = useState<string | null>(null);
  const openId = picked ?? hashed;
  // a link to a conversation takes the screen even when a row the person pressed earlier is still open ("picked" wins over the address only until an address comes from outside)
  useOnLink(() => setOpenId(null));
  const data = useMemo(
    () =>
      inboxData(rt, (id) => {
        setOpenId(id);
        opened({ subject: { type: "conversation", id } });
      }),
    [rt, opened],
  );
  const has = useInboxSources(rt.screens, rt.me.id);
  const { target } = usePlaceHash();
  // nothing flows in and no item was asked for: the connect screen, not an empty Inbox (an item from a link or an agent still opens)
  if (has === false && !openId && !target.args["contactId"] && target.screen !== "inbox.unmatched") {
    return (
      <InboxDataProvider value={data}>
        <View testID="inbox-place" style={st.row}>
          <ConnectChannel />
        </View>
      </InboxDataProvider>
    );
  }
  return (
    <InboxDataProvider value={data}>
      <InboxStateProvider
        initial={{
          ...scopeOfArgs(target.args),
          ...linkMain(target),
        }}
      >
        <InboxFrame rt={rt} openId={openId} close={() => setOpenId("")} />
      </InboxStateProvider>
    </InboxDataProvider>
  );
}

export default function InboxPlace(): ReactElement {
  const rt = useOptionalShellRuntime();
  return rt ? <InboxView rt={rt} /> : <InboxLoading />;
}

const st = StyleSheet.create({
  row: { flex: 1, flexDirection: "row", minHeight: 0, backgroundColor: "var(--win)" as string },
  side: { width: SIDEBAR_W, minHeight: 0 },
  sideCol: { minHeight: 0 },
  sideSlot: { flex: 1, minHeight: 0 },
  main: { flex: 1, minWidth: 0, minHeight: 0 },
  backChip: { alignSelf: "flex-start", paddingHorizontal: 14, paddingVertical: 10 },
  backText: { fontSize: 14, color: "var(--accent)" as string },
});
