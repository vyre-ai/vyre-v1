// The list side of Needs you: the requests, then the older ones, the withdrawn ones and what agents left undone, each part under its own quiet label.
import type { ReactElement } from "react";
import { StyleSheet, Text, View } from "react-native";
import { VirtualList } from "../../../../../../ui/src/VirtualList/index.tsx";
import type { VirtualWindow } from "../../../../../../ui/src/VirtualList/index.tsx";
import type { Item } from "./model.ts";
import type { UndoneRow } from "./NotDone.tsx";

function keyOfItem(i: Item): string {
  return i.task.id;
}

/** The list of requests: ui/VirtualList over ui/Row, 44 high because every row has its second line. Withdrawn requests, and last what agents left undone,
 * follow under their own label (same 44 px). */
type Entry = { key: string; item: Item } | { key: string; label: string } | UndoneRow;
export function NeedList({
  items,
  older,
  withdrawn,
  undone,
  render,
  window,
}: {
  items: readonly Item[];
  older: readonly Item[];
  withdrawn: readonly Item[];
  undone: readonly UndoneRow[];
  render: (i: Item) => ReactElement;
  window?: VirtualWindow;
}): ReactElement {
  const entries: Entry[] = [];
  for (const item of items) {
    // what has waited days gets its own heading, only when something newer is above it
    if (older.length > 0 && item === older[0]) entries.push({ key: "label:older", label: "Older" });
    entries.push({ key: keyOfItem(item), item });
  }
  if (withdrawn.length > 0) {
    entries.push({ key: "label:withdrawn", label: "Withdrawn" });
    for (const item of withdrawn) entries.push({ key: keyOfItem(item), item });
  }
  if (undone.length > 0) entries.push({ key: "label:undone", label: "Not done" }, ...undone);
  const renderEntry = (e: Entry): ReactElement =>
    "item" in e ? render(e.item) : "row" in e ? e.row : <ListLabel label={e.label} testID={`needs-${e.key.slice("label:".length)}-label`} />;
  return (
    <VirtualList
      data={entries}
      rowHeight={44}
      keyOf={(e) => e.key}
      renderItem={renderEntry}
      {...(window ? { window } : {})}
    />
  );
}

/** The quiet label above a part of the list: a section heading, not a list item. */
function ListLabel({ label, testID }: { label: string; testID: string }): ReactElement {
  return (
    <View testID={testID} style={st.label}>
      <Text accessibilityRole="header" style={st.labelText}>
        {label}
      </Text>
    </View>
  );
}

const st = StyleSheet.create({
  label: { height: 44, justifyContent: "flex-end", paddingHorizontal: 10, paddingBottom: 6 },
  labelText: { fontSize: 11.5, fontWeight: "600", color: "var(--ink-3)" as string },
});
