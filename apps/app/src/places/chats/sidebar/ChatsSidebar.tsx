// The Chats sidebar: the frame the Chats place puts in the shell. What it lists and does is SideChats.tsx.
import { SidebarContent } from "../../../shell/sidebar/index.ts";
import type { SidebarSlotApi } from "../../../shell/sidebar/index.ts";
import type { ReactElement } from "react";
import { StyleSheet, View } from "react-native";
import type { VirtualWindow } from "../../../../../../ui/src/VirtualList/index.tsx";
import { ChatsSidebarDataProvider, useOptionalSidebarData } from "./data.tsx";
import type { ChatsSidebarData } from "./data.tsx";
import type { FilterId } from "./layout.ts";
import { SideChats } from "./SideChats.tsx";

/** `window` pins which entries are drawn (tests and screenshots draw them all); the shell leaves it out and the list windows by scroll. `slot` lets the phone leave the list for the chat.
 * `open` is what the place middle shows (`openKeyOf` in mounts/route.ts): its row is the one drawn selected, whatever opened it. */
export function ChatsSidebar({
  data,
  window,
  slot,
  open,
  startFilter,
}: {
  data?: ChatsSidebarData;
  window?: VirtualWindow;
  slot?: SidebarSlotApi | undefined;
  open?: string | null;
  startFilter?: FilterId;
}): ReactElement {
  const ctx = useOptionalSidebarData();
  const value = data ?? ctx;
  if (!value) return <ChatsSidebarLoading />;
  return (
    <ChatsSidebarDataProvider value={value}>
      <SideChats
        slot={slot}
        {...(window ? { window } : {})}
        {...(open !== undefined ? { open } : {})}
        {...(startFilter ? { startFilter } : {})}
      />
    </ChatsSidebarDataProvider>
  );
}

/** Put this inside the Chats place: it registers the Chats sidebar in the shell shared slot, so it collapses and lands on the phone like every place. */
export function ChatsSidebarSlot({
  data,
  window,
  open,
}: {
  data?: ChatsSidebarData;
  window?: VirtualWindow;
  open?: string | null;
}): ReactElement {
  return (
    <SidebarContent title="Chats" noSearch>
      {(_query, slot) => (
        <ChatsSidebar
          slot={slot}
          {...(data ? { data } : {})}
          {...(window ? { window } : {})}
          {...(open !== undefined ? { open } : {})}
        />
      )}
    </SidebarContent>
  );
}

/** The frame before data: it keeps the place of the rows, so nothing moves when the data arrives. */
export function ChatsSidebarLoading(): ReactElement {
  return <View testID="chats-sidebar-loading" accessibilityLabel="Loading" style={st.root} />;
}

const st = StyleSheet.create({ root: { flex: 1, minHeight: 0, paddingHorizontal: 8 } });
