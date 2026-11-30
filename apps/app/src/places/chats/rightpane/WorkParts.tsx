// The small pieces of the Computer tab as drawn (AGENT-COMPUTER-2026-11-13.md part A): a state dot, a section head with its dot and word, a group head with the owner's face.
import type { ReactElement } from "react";
import { StyleSheet, Text, View } from "react-native";
import { Avatar } from "../../../../../../ui/src/Avatar/index.tsx";
import { Face } from "./parts.tsx";
import type { Dot as DotTone } from "./work-model.ts";

const color = (t: DotTone): string =>
  t === "run" ? "var(--ok)" : t === "wait" ? "var(--warn)" : t === "dead" ? "var(--danger)" : "var(--ink-4)";

/** Green is running, amber waiting, grey idle, hollow grey asleep, red ended. */
export function Dot({ tone, size = 7 }: { tone: DotTone; size?: number }): ReactElement {
  const hollow = tone === "zz";
  return (
    <View
      testID={`dot-${tone}`}
      aria-hidden
      style={{
        width: size,
        height: size,
        borderRadius: size,
        flexShrink: 0,
        flexGrow: 0,
        backgroundColor: hollow ? "transparent" : color(tone),
        borderWidth: hollow ? 1.2 : 0,
        borderColor: color(tone),
      }}
    />
  );
}

/** "Terminals", then a dot and one word; the quiet buttons go at the right. */
/** The words a head's dot already says (running, ready, asleep, live): drawn for a screen reader only, so the head shows an indicator and not a word (owner rule, 4 Nov). */
export const dotSays = (word: string): boolean => ["Ready", "Running", "Asleep", "Live", "Idle"].includes(word);

export function SectionHead({
  text,
  dot,
  word,
  right,
  testID,
}: {
  text: string;
  dot?: DotTone;
  word?: string;
  right?: ReactElement | null;
  testID?: string;
}): ReactElement {
  return (
    <View testID={testID} style={st.head}>
      <Text accessibilityRole="header" style={st.headText}>
        {text}
      </Text>
      {dot ? <Dot tone={dot} /> : null}
      {word ? <Text style={dotSays(word) ? st.srOnly : st.headWord}>{word}</Text> : null}
      <View style={{ flex: 1 }} />
      {right ?? null}
    </View>
  );
}

/** An owner's face and name, with one quiet word after it ("helper", "own tab"). */
export function GroupHead({
  name,
  tag,
  agent,
}: {
  name: string;
  tag?: string | undefined;
  agent: boolean;
}): ReactElement {
  return (
    <View testID={`group-${name}`} style={st.group}>
      {agent ? <Face name={name} size={16} /> : <Avatar name={name} kind="person" size={16} />}
      <Text style={st.groupName}>{name}</Text>
      {tag ? <Text style={st.groupTag}>{tag}</Text> : null}
    </View>
  );
}

const st = StyleSheet.create({
  head: {
    minHeight: 30,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 24,
    paddingTop: 22,
    paddingBottom: 6,
  },
  headText: { fontSize: 12, fontWeight: "500", color: "var(--ink-3)" as string },
  headWord: { fontSize: 12, color: "var(--ink-3)" as string },
  srOnly: { position: "absolute", width: 1, height: 1, overflow: "hidden", opacity: 0 },
  group: { flexDirection: "row", alignItems: "center", gap: 7, paddingHorizontal: 24, paddingTop: 8, paddingBottom: 2 },
  groupName: { fontSize: 12.5, color: "var(--ink-2)" as string },
  groupTag: { fontSize: 11.5, color: "var(--ink-4)" as string },
});

/**
 * The full-screen sheets (a terminal, the browser) as the prototype draws them: on a wide screen a near-full sheet with the page dimmed behind it, on a phone the whole screen. One place for both, so the two
 * sheets are the same size and the same corners.
 */
export const SHEET_INSET = 100;
export const sheetFrame = (windowWidth: number): Record<string, unknown> =>
  windowWidth >= 900
    ? {
        top: 20,
        bottom: 20,
        left: SHEET_INSET,
        right: SHEET_INSET,
        borderRadius: 14,
        borderWidth: 1,
        borderColor: "var(--line-2)",
        overflow: "hidden",
      }
    : {};
/** What the dimmed page behind a sheet is blurred with, so nothing of it can be read past the sheet's edges (the chat's right pane showed beside a terminal, 1 Dec 2026). */
export const SCRIM_BLUR = { backdropFilter: "blur(18px)", WebkitBackdropFilter: "blur(18px)" } as never;

/** The dimmed page behind a sheet that does not fill the screen. It is only drawn when the sheet is inset. */
export function SheetScrim({ windowWidth }: { windowWidth: number }): ReactElement | null {
  return windowWidth >= 900 ? (
    <View
      testID="sheet-scrim"
      aria-hidden
      style={{
        position: "fixed" as never,
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 99997,
        backgroundColor: "rgba(0,0,0,0.5)",
        ...SCRIM_BLUR,
      }}
    />
  ) : null;
}
