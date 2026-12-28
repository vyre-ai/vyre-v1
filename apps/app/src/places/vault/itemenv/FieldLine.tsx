// One field of a vault item: its name, its hidden value, and the eye and copy buttons.
import { useState } from "react";
import type { ReactElement } from "react";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { useRowHover } from "../../../../../../ui/src/Row/rowhover.ts";
import { Glyph, IconBtn, Mono } from "../layout/parts.tsx";
import { MASK } from "./env.ts";

interface FieldLineProps {
  view: "env" | "fields";
  fieldKey: string;
  secret: boolean;
  hasValue: boolean;
  value: string | undefined;
  canSee: boolean;
  online: boolean;
  busy: boolean;
  onReveal: () => void;
  onHide: () => void;
  onCopy: () => void;
}

function byKeyboard(e: unknown): boolean {
  const el = (e as { target?: { matches?: (q: string) => boolean } }).target;
  return el?.matches?.(":focus-visible") ?? true;
}

/** One field. Hover, focus or a revealed value shows the tools; on a touch screen they always show. */
export function FieldLine({
  view,
  fieldKey,
  secret,
  hasValue,
  value,
  canSee,
  online,
  busy,
  onReveal,
  onHide,
  onCopy,
}: FieldLineProps): ReactElement {
  const { over, shown: pointed, rowHover } = useRowHover();
  const [focus, setFocus] = useState(false);
  const shown = value !== undefined;
  const tools = canSee && (pointed || focus || shown);
  const text = shown ? value : hasValue ? MASK : "";
  // Focus anywhere in the row shows the tools, but only focus the keyboard would show: a mouse click must not pin them.
  const focusProps = {
    onFocus: (e: unknown) => setFocus(byKeyboard(e)),
    onBlur: () => setFocus(false),
  };
  return (
    <View
      accessibilityRole="group"
      accessibilityLabel={`${fieldKey}${shown ? "" : ", hidden"}`}
      testID={`env-line-${fieldKey}`}
      {...rowHover}
      {...focusProps}
      style={[s.line, over && { backgroundColor: "var(--hover)" as string }]}
    >
      {/* Only this part copies. A press that starts on a tool and slips off it must not reach a copy. */}
      <Pressable onPress={onCopy} disabled={!canSee} style={s.press}>
        {view === "env" ? (
          <View style={s.lineMain}>
            <Mono size={13}>{fieldKey}</Mono>
            <Text style={s.eq}>=</Text>
            <Text
              numberOfLines={1}
              style={[s.val, !shown && { color: "var(--ink-3)" as string, letterSpacing: 1 }]}
              testID={`env-value-${fieldKey}`}
            >
              {text}
            </Text>
          </View>
        ) : (
          <View style={s.lineMain}>
            <View style={{ width: 190 }}>
              <Mono size={12.5}>{fieldKey}</Mono>
              <View style={s.badge}>
                <Glyph name={secret ? "lock" : "eye"} size={11} />
                <Text style={s.badgeText}>{secret ? "Secret" : "Plain"}</Text>
              </View>
            </View>
            <Text
              numberOfLines={1}
              style={[s.val, !shown && { color: "var(--ink-3)" as string, letterSpacing: 1 }]}
              testID={`env-value-${fieldKey}`}
            >
              {text}
            </Text>
          </View>
        )}
      </Pressable>
      <View style={[s.tools, { opacity: tools ? 1 : 0, pointerEvents: tools ? "auto" : "none" }]}>
        <IconBtn
          icon={shown ? "eyeOff" : "eye"}
          label={shown ? `Hide ${fieldKey}` : `Reveal ${fieldKey}`}
          testID={`env-reveal-${fieldKey}`}
          onPress={shown ? onHide : onReveal}
          color={!online || busy ? "var(--ink-4)" : "var(--ink-3)"}
        />
        <IconBtn icon="copy" label={`Copy ${fieldKey}`} testID={`env-copy-${fieldKey}`} onPress={onCopy} />
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  line: {
    minHeight: 34,
    flexDirection: "row",
    alignItems: "center",
    paddingRight: 8,
    borderRadius: 7,
  },
  press: {
    flex: 1,
    minWidth: 0,
    alignSelf: "stretch",
    justifyContent: "center",
    paddingLeft: 8,
    paddingVertical: 4,
    borderRadius: 7,
  },
  lineMain: { minWidth: 0, flexDirection: "row", alignItems: "center", gap: 8 },
  eq: { color: "var(--ink-3)" as string, fontFamily: "var(--mono)" as string, fontSize: 13 },
  val: { flex: 1, minWidth: 0, fontFamily: "var(--mono)" as string, fontSize: 13, color: "var(--ink)" as string },
  tools: { flexDirection: "row", gap: 2, marginLeft: 8 },
  badge: { flexDirection: "row", alignItems: "center", gap: 4, marginTop: 1 },
  badgeText: { fontSize: 11.5, color: "var(--ink-3)" as string },
});
