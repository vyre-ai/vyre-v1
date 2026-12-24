// The way home from an old page: back to the 2.0 page the person came from, else the front.
import type { ReactElement } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { leaveOld } from "./front.ts";
import { goBack } from "./older.ts";

export function BackToNew(): ReactElement {
  return (
    <View style={s.line}>
    <Pressable
      testID="back-to-vyre"
      accessibilityRole="link"
      onPress={() => {
        leaveOld();
        goBack();
      }}
      style={s.back}
    >
      <Text style={s.text}>Back to Vyre 2.0</Text>
    </Pressable>
    </View>
  );
}

// A line of its own above the old page: laid over it, it sat on the page's own buttons.
const s = StyleSheet.create({
  line: { flexDirection: "row", justifyContent: "flex-end", paddingVertical: 3, paddingHorizontal: 12, backgroundColor: "var(--win)" as string },
  back: {
    height: 26,
    paddingHorizontal: 10,
    justifyContent: "center",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "var(--line-2)" as string,
  },
  text: { fontSize: 12.5, color: "var(--ink)" as string },
});
