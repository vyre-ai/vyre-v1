// Asked right after somebody's role in a project ended: the chats they were given by name do not go with the role, so whoever ended it chooses. Taking them out is the first choice, keeping them the second.
// Only the owner of a chat can take others out of it; one that belongs to somebody else says whose it is.
import { useState } from "react";
import type { ReactElement } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { Dialog } from "../../../../../../ui/src/Dialog/index.tsx";
import { plural } from "./model.ts";

export interface StillInChat {
  threadId: string;
  title?: string;
  ownerId?: string;
  youMayRemove: boolean;
}

export function StillIn({
  person,
  chats,
  nameOf,
  takeOut,
  onClose,
}: {
  person: { id: string; name: string };
  chats: readonly StillInChat[];
  nameOf(id: string): string;
  /** Take the person out of one chat; a refusal throws. */
  takeOut(threadId: string): Promise<unknown>;
  onClose(): void;
}): ReactElement {
  const [left, setLeft] = useState(chats);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const mine = left.filter((c) => c.youMayRemove);
  const go = async (): Promise<void> => {
    setBusy(true);
    setFailed(false);
    const done = await Promise.allSettled(mine.map((c) => takeOut(c.threadId)));
    const out = new Set(mine.filter((_, i) => done[i]?.status === "fulfilled").map((c) => c.threadId));
    if (out.size === mine.length) return onClose();
    setLeft(left.filter((c) => !out.has(c.threadId)));
    setFailed(true);
    setBusy(false);
  };
  return (
    <Dialog
      title={`${person.name} is still in ${plural(left.length, "chat")} of this project`}
      onClose={onClose}
      testID="still-in"
      actions={
        mine.length > 0
          ? [
              { label: `Keep ${person.name}`, onPress: onClose, disabled: busy, testID: "still-in-keep" },
              { label: `Take ${person.name} out`, primary: true, initial: true, disabled: busy, onPress: () => void go(), testID: "still-in-out" },
            ]
          : [{ label: "Close", onPress: onClose, testID: "still-in-close" }]
      }
    >
      <ScrollView style={s.list}>
        {left.map((c) => (
          <View key={c.threadId} style={s.row} testID={`still-in:${c.threadId}`}>
            <Text style={s.title} numberOfLines={1}>
              {c.title ?? "Untitled chat"}
            </Text>
            {c.youMayRemove || c.ownerId === undefined ? null : (
              <Text style={s.note} numberOfLines={1}>
                {c.ownerId === person.id ? `${person.name} started it` : `Only ${nameOf(c.ownerId)} can take ${person.name} out`}
              </Text>
            )}
          </View>
        ))}
      </ScrollView>
      {failed ? (
        <Text style={s.failed} accessibilityRole="alert" testID="still-in-failed">
          {`${person.name} is still in these. Try again.`}
        </Text>
      ) : null}
    </Dialog>
  );
}

const s = StyleSheet.create({
  list: { maxHeight: 260 },
  row: { minHeight: 34, paddingVertical: 6, justifyContent: "center", gap: 2 },
  title: { fontSize: 13.5, color: "var(--ink)" as string },
  note: { fontSize: 12.5, color: "var(--ink-2)" as string },
  failed: { fontSize: 12.5, color: "var(--danger)" as string, marginTop: 8 },
});
