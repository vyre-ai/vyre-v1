// ui/WhoOpens: who can open a project and its files, as one plain choice of two. Used where a project is made and under Add people. The line below says what the choice does.
import type { ReactElement } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Segmented } from "../Segmented/index.tsx";

/** "space": everybody in the company. "added": the people added, and admins. ("me" is set only from a record's Share sheet and selects neither.) */
export type Opens = "space" | "added" | "me";

export const OPENS_TITLE = "Who can open it";
export const OPENS_LINE: Readonly<Record<Opens, string>> = {
  space: "Everybody in the company can open the project and its files.",
  added: "Only people added, and admins, can open the project and its files.",
  me: "Only its owner can open the project and its files, until people are added.",
};
const OPTIONS = [
  { id: "space" as const, label: "Everybody" },
  { id: "added" as const, label: "Only people added" },
];

export function WhoOpens({
  value,
  onChange,
  saving = false,
  testID = "who-opens",
}: {
  value: Opens;
  /** Left out: the viewer may not change it, and only the line is shown. */
  onChange?: ((next: "space" | "added") => void) | undefined;
  testID?: string;
  /** A change is on its way: the line does not say what it does until the server has taken it. */
  saving?: boolean;
}): ReactElement {
  return (
    <View style={s.box} testID={testID}>
      <Text style={s.title}>{OPENS_TITLE}</Text>
      {onChange ? (
        <Segmented
          label={OPENS_TITLE}
          testID={`${testID}-pick`}
          value={value}
          options={OPTIONS}
          onChange={(next) => {
            if (next !== "me") onChange(next);
          }}
        />
      ) : null}
      <Text style={s.line} testID={`${testID}-line`}>
        {saving ? "Saving…" : OPENS_LINE[value]}
      </Text>
    </View>
  );
}

const s = StyleSheet.create({
  box: { gap: 6, maxWidth: 420, alignSelf: "stretch" },
  title: { fontSize: 11.5, color: "var(--ink-4)" as string },
  line: { fontSize: 12.5, lineHeight: 17, color: "var(--ink-3)" as string },
});
