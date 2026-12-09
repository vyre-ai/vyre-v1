// The Chats place (spec 3.2): the sidebar (Needs you, Agents, Channels, Chats) in the shell's slot on the left, the open chat in the middle, the agent's pane on the right. It only composes what exists: ChatsSidebar,
// Conversation and ChatRightPane (which draws its tabs in the shared TabStrip inside the shared SidePane). The shell gives it the three data bags; the pane toggle's state lives here because
// it also drives the chat header's button. The sidebar is drawn by the shell in its shared place sidebar slot (collapse, search, and on a phone the list before the chat); under 640 px the pane is left out.
import { SIDEBAR } from "../../../../../ui/src/SidePane/layout.ts";
import { useMemo, useState } from "react";
import type { ReactElement } from "react";
import { StyleSheet, View, useWindowDimensions } from "react-native";
import { ChatRightPane } from "./rightpane/ChatRightPane.tsx";
import { DeskHost } from "./rightpane/Desk.tsx";
import { CrewProvider } from "./crew/context.tsx";
import { SessionProvider } from "./session/context.tsx";
import type { ChatRightPaneData } from "./rightpane/data.tsx";
import { Conversation } from "./conversation/Conversation.tsx";
import type { ConversationData } from "./conversation/data.tsx";
import { ChatsSidebarSlot } from "./sidebar/ChatsSidebar.tsx";
import type { ChatsSidebarData } from "./sidebar/data.tsx";
import type { VirtualWindow } from "../../../../../ui/src/VirtualList/index.tsx";
import type { PaneKind } from "./rightpane/model.ts";

export const SIDEBAR_W = SIDEBAR.def;
export const WIDE = 640;

export interface ChatsPlaceProps {
  sidebar: ChatsSidebarData;
  conversation: ConversationData;
  pane: ChatRightPaneData;
  /** Whether the pane starts open (it does on a wide screen). */
  paneOpen?: boolean;
  /** Pins which rows are drawn (tests and screenshots draw them all). */
  window?: VirtualWindow;
  /** What the open chat is (its pane's tabs follow it). Left out: the agent's pane as before. */
  paneKind?: PaneKind;
}

export function ChatsPlace({
  sidebar,
  conversation,
  pane,
  paneOpen = true,
  window,
  paneKind,
}: ChatsPlaceProps): ReactElement {
  const width = useWindowDimensions().width;
  const wide = width === 0 || width >= WIDE;
  const [open, setOpen] = useState(paneOpen);
  // The chat's own button toggles the same pane the pane's toggle does.
  const chat = useMemo<ConversationData>(
    () => ({ ...conversation, nav: { ...conversation.nav, togglePane: () => setOpen((o) => !o) } }),
    [conversation],
  );
  return (
    <CrewProvider call={conversation.call} threadId={conversation.threadId} onShow={() => setOpen(true)}>
      <SessionProvider threadId={conversation.threadId}>
        <View testID="chats-place" style={st.root}>
          <ChatsSidebarSlot data={sidebar} {...(window ? { window } : {})} />
          <View testID="chats-place-chat" style={st.chat}>
            <Conversation data={chat} />
          </View>
          {wide ? (
            <ChatRightPane
              data={pane}
              open={open}
              onToggle={() => setOpen((o) => !o)}
              {...(paneKind ? { kind: paneKind } : {})}
              {...(window ? { window } : {})}
            />
          ) : null}
          <DeskHost />
        </View>
      </SessionProvider>
    </CrewProvider>
  );
}

const st = StyleSheet.create({
  root: { flex: 1, minHeight: 0, flexDirection: "row", backgroundColor: "var(--win)" as string },
  chat: { flex: 1, minWidth: 0 },
});
