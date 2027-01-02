// ui/Row: the one list item. Hover and selection paint the whole row, edge to edge (spec UI rows).
// Least height 28 with one line, 44 with a note, 62 for the two-line variant: a list can lay rows out without measuring, because the text never wraps (one line, or two clamped), and a row
// whose content is taller (a button in the trailing slot, a note that wraps in a card) simply grows, so nothing paints over the next row. The note sits under the title.
// Optional leading and trailing slots sit inside the Pressable, so the hover and selection paint stays whole-row (ruling 36): leading and trailing are centred to the text column.
// Colours are skin tokens (CSS variables on web), so a skin switch repaints with no re-render.

import { createContext, createElement, memo, useContext, useState } from "react";
import type { ReactElement, ReactNode } from "react";
import { Platform, Pressable, StyleSheet, Text, View } from "react-native";
import type { RowProps } from "./props.ts";
import { injectCss } from "../theme/css.ts";
import { keepEvent, pressTransition, useArmed, useNavRows } from "../theme/pending.ts";
import { rounded } from "../tokens/corners.ts";

export type { RowProps } from "./props.ts";

export const ROW_HEIGHT = 28;
export const ROW_HEIGHT_WITH_NOTE = 44;
export const ROW_HEIGHT_TALL = 62;

export function rowHeight(note?: string, tall = false): number {
  if (tall) return ROW_HEIGHT_TALL;
  return note ? ROW_HEIGHT_WITH_NOTE : ROW_HEIGHT;
}

// On the web a row is plain elements, not React Native views: a list scrolls by mounting a few rows a frame, and what one row costs is what a scroll costs (the Records table and the Files list
// were over the frame budget on the views alone). The styles come from one stylesheet set once; only what changes per row (height, hover and selection tokens) is inline. Every list gets this, and
// the test ids, heights, tokens and keys are the ones the views drew. Off the web the Pressable below draws the row.
// The layout is set inline (element styles from script are always allowed, so a page that drops injected <style> text still lays a row out); the sheet only adds what inline cannot, the hover paint.
let cssDone = false;
function ensureRowCss(): void {
  if (cssDone) return;
  const d = (globalThis as { document?: Parameters<typeof injectCss>[0] }).document;
  if (!d || !d.head) return;
  injectCss(
    d,
    "vyre-ui-row",
    ".vyre-row:hover{background-color:var(--hover)}.vyre-row{outline-offset:-2px;cursor:pointer}.vyre-row .vyre-lock{opacity:0;margin-left:6px;font-size:11px}.vyre-row:hover .vyre-lock{opacity:.6}.vyre-row .vyre-hover-act{opacity:0}.vyre-row:hover .vyre-hover-act,.vyre-row:focus-within .vyre-hover-act{opacity:1}@media (hover:none){.vyre-row .vyre-hover-act{opacity:1}}",
  );
  cssDone = true;
}
ensureRowCss();

const ROW_S = {
  display: "flex",
  flexDirection: "row",
  alignItems: "center",
  flexShrink: 0,
  position: "relative",
  boxSizing: "border-box",
  width: "100%",
  padding: "0 8px",
  borderRadius: 11,
} as const;
/** The row at each of its heights, with the 2.0 corner for it. Made once: these elements do not pass react-native-web, and a row must stay cheap to draw. */
const ROW_AT = new Map(
  [ROW_HEIGHT, ROW_HEIGHT_WITH_NOTE, ROW_HEIGHT_TALL].map((minHeight) => [minHeight, rounded({ ...ROW_S, minHeight })] as const),
);
const LEAD_S = {
  flex: "none",
  display: "flex",
  flexDirection: "row",
  alignItems: "center",
  justifyContent: "center",
} as const;
const TRAIL_S = { flex: "none", display: "flex", flexDirection: "row", alignItems: "center", marginLeft: 8 } as const;
const TEXT_S = {
  flex: "1 1 0%",
  minWidth: 0,
  display: "flex",
  flexDirection: "column",
  justifyContent: "center",
} as const;
const TITLE_S = {
  color: "var(--ink)",
  fontSize: 13,
  lineHeight: "18px",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
} as const;
const TLINE_S = { display: "flex", flexDirection: "row", alignItems: "baseline", minWidth: 0, gap: 6 } as const;
const TITLE_IN_LINE_S = { ...TITLE_S, flex: "none", maxWidth: "70%" } as const;
const SUFFIX_S = {
  flex: "0 1 auto",
  minWidth: 0,
  color: "var(--ink-3)",
  fontSize: 12,
  lineHeight: "18px",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
} as const;
const MARKS_S = { flex: "none", display: "flex", flexDirection: "row", alignItems: "center", gap: 4 } as const;
const NOTE_S = {
  color: "var(--ink-3)",
  fontSize: 11.5,
  lineHeight: "16px",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
} as const;
const NOTE2_S = {
  color: "var(--ink-3)",
  fontSize: 11.5,
  lineHeight: "16px",
  whiteSpace: "pre-line",
  overflow: "hidden",
  display: "-webkit-box",
  WebkitBoxOrient: "vertical",
  WebkitLineClamp: 2,
} as const;

const TITLE_WRAP_S = {
  color: "var(--ink)",
  fontSize: 13,
  lineHeight: "18px",
  overflow: "hidden",
  display: "-webkit-box",
  WebkitBoxOrient: "vertical",
  WebkitLineClamp: 2,
  overflowWrap: "anywhere",
} as const;
const TITLE_IN_LINE_WRAP_S = { ...TITLE_WRAP_S, flex: "0 1 auto", minWidth: 0 } as const;
/** On a phone a title may run to two lines instead of one clipped one (the Console turns it on below 900 wide). The row grows with it, as it does for a taller trailing slot. */
const MONO_TITLE = { fontFamily: "var(--mono, ui-monospace, Menlo, monospace)", fontSize: 13 };
export const RowWrapContext = createContext(false);

const h = createElement;

type Measured = { scrollWidth: number; clientWidth: number; scrollHeight: number; clientHeight: number };
type RowEl = { querySelectorAll(q: string): ArrayLike<Measured> };
/** Is any text inside this row cut off, with dots or by a line clamp? */
export function isCut(row: RowEl | null | undefined): boolean {
  return row
    ? Array.from(row.querySelectorAll("span,div")).some(
        (n) => n.scrollWidth > n.clientWidth + 1 || n.scrollHeight > n.clientHeight + 1,
      )
    : false;
}
/**
 * A row that cuts its text with dots gives the whole text in the app's one tooltip (the title attribute, as ui/Tooltip and ui/Tip do) when the pointer reaches it, and only then: a row whose text fits has no
 * tooltip repeating what is on the screen. The tooltip is React state, so a redraw of the row never drops it. The browser draws a title tooltip for the pointer only, never on keyboard focus: the screen-set work
 * (contract P3) needs one real tooltip that also opens on focus. Focus still fills the title, which a screen reader reads as the row's description.
 */
export function useCutTip(full: string): {
  title: string | undefined;
  onMouseEnter(e: { currentTarget?: unknown }): void;
  onFocus(e: { currentTarget?: unknown }): void;
} {
  const [cut, setCut] = useState(false);
  const check = (e: { currentTarget?: unknown }): void => setCut(isCut(e.currentTarget as RowEl | null));
  return { title: cut ? full : undefined, onMouseEnter: check, onFocus: check };
}

function WebRow(props: RowProps): ReactElement {
  const {
    inert = false,
    hint,
    locked = false,
    id,
    title,
    titleSuffix,
    titleMarks,
    noteLead,
    noteLeadTone = "accent",
    noteAction,
    tall = false,
    emphasis = false,
    mono = false,
    quiet = false,
    note,
    hovered = false,
    accentLit = false,
    leading,
    trailing,
    onPress: pressed,
    domProps,
  } = props;
  ensureRowCss();
  // A row that leads somewhere (a list inside ui NavRows: a place's sidebar, a list of files) answers its press at once (r41, ui/theme/pending.ts): it is lit as selected in the frame of the
  // press, the row that was selected gives way, and what the press opens is made after that frame. Any other row (a toggle, a menu line, a picker) is pressed as it always was.
  const nav = useNavRows();
  const selectable = nav && props.selected !== undefined && id !== undefined;
  const arm = useArmed(selectable ? id : undefined, props.selected === true);
  const selected = arm === 1 || (props.selected === true && arm !== -1);
  const onPress =
    pressed && selectable
      ? (e?: unknown): void => {
          const ev = keepEvent(e);
          pressTransition(() => pressed(ev), id);
        }
      : pressed;
  const filled = accentLit && hovered && !selected;
  const inkOn = filled ? { color: "var(--accent-ink)" } : null;
  const inkQuiet = quiet && !emphasis && !filled ? { color: "var(--ink-2)" } : null;
  const tid = (suffix: string): string | undefined => (id ? `row-${id}${suffix}` : undefined);
  const { style: extra, ...dom } = (domProps ?? {}) as { style?: Record<string, unknown> } & Record<string, unknown>;
  const wrapTitle = useContext(RowWrapContext);
  const titleBase = wrapTitle ? TITLE_WRAP_S : TITLE_S;
  const full = [titleSuffix ? `${title} ${titleSuffix}` : title, [noteLead, note].filter((x) => x).join(" \u00b7 ")]
    .filter((x) => x !== "")
    .join("\n");
  const tip = useCutTip(full);
  const mine =
    hint === undefined
      ? (name: "onMouseEnter" | "onFocus") =>
          (e: { currentTarget?: unknown }): void => {
            tip[name](e);
            (dom[name] as ((e: unknown) => void) | undefined)?.(e);
          }
      : null;
  const titleEl = h(
    "span",
    {
      style: {
        ...(emphasis ? { ...titleBase, ...BOLD } : titleBase),
        ...(mono ? MONO_TITLE : null),
        ...inkQuiet,
        ...inkOn,
      },
    },
    title,
  );
  return h(
    "div",
    {
      // a row nothing presses (no onPress, no list that handles it through domProps) is not a button: it is not announced or focused as one
      ...((onPress && !inert) || domProps !== undefined
        ? { role: "button", tabIndex: 0, "aria-selected": selected }
        : { role: "listitem" }),
      "aria-label": title,
      "data-testid": tid(""),
      className: inert ? "vyre-row-plain" : "vyre-row",
      ...(hint !== undefined ? { title: hint } : tip.title !== undefined ? { title: tip.title } : {}),
      style: {
        ...ROW_AT.get(rowHeight(note, tall)),
        ...(onPress && !inert ? { cursor: "pointer" } : inert ? { cursor: "default" } : null),
        ...(selected ? SELECTED : filled ? HOVER_ACCENT : hovered ? HOVER : null),
        ...extra,
      },
      ...(onPress && !inert
        ? {
            onClick: (e: unknown) => onPress(e as never),
            onKeyDown: (e: { key?: string; preventDefault?: () => void }) => {
              if (e.key === "Enter" || e.key === " ") {
                e.preventDefault?.();
                onPress(e as never);
              }
            },
          }
        : {}),
      ...dom,
      ...(mine ? { onMouseEnter: mine("onMouseEnter"), onFocus: mine("onFocus") } : {}),
    },
    leading ? h("div", { style: LEAD_S, "data-testid": tid("-leading") }, leading) : null,
    h(
      "div",
      { style: TEXT_S },
      titleSuffix || titleMarks
        ? h(
            "div",
            { style: TLINE_S },
            h(
              "span",
              {
                style: emphasis
                  ? { ...(wrapTitle ? TITLE_IN_LINE_WRAP_S : TITLE_IN_LINE_S), ...BOLD }
                  : { ...(wrapTitle ? TITLE_IN_LINE_WRAP_S : TITLE_IN_LINE_S), ...inkQuiet },
              },
              title,
            ),
            titleSuffix ? h("span", { style: SUFFIX_S, "data-testid": tid("-suffix") }, titleSuffix) : null,
            titleMarks ? h("div", { style: MARKS_S, "data-testid": tid("-marks") }, titleMarks) : null,
          )
        : titleEl,
      note
        ? h(
            "div",
            {
              style: {
                ...(tall || wrapTitle ? NOTE2_S : NOTE_S),
                ...(filled ? { color: "var(--accent-ink)", opacity: 0.8 } : null),
              },
            },
            noteLead
              ? h(
                  "span",
                  { "data-testid": tid("-notelead"), style: noteLeadTone === "warning" ? NOTE_LEAD_WARN : NOTE_LEAD },
                  noteLead,
                )
              : null,
            noteLead ? " \u00b7 " : null,
            note,
            noteAction ? " \u00b7 " : null,
            noteAction
              ? h(
                  "span",
                  {
                    role: "button",
                    tabIndex: 0,
                    "data-testid": noteAction.testID,
                    "aria-label": noteAction.label,
                    style: { ...NOTE_LEAD, cursor: "pointer" },
                    onClick: (e: { stopPropagation(): void }) => {
                      e.stopPropagation();
                      noteAction.onPress();
                    },
                    onKeyDown: (e: { key: string; preventDefault(): void; stopPropagation(): void }) => {
                      if (e.key !== "Enter" && e.key !== " ") return;
                      e.preventDefault();
                      e.stopPropagation();
                      noteAction.onPress();
                    },
                  },
                  noteAction.label,
                )
              : null,
          )
        : null,
    ),
    trailing ? h("div", { style: TRAIL_S, "data-testid": tid("-trailing") }, trailing) : null,
    locked
      ? h(
          "span",
          {
            className: "vyre-lock",
            "data-testid": tid("-lock"),
            "aria-hidden": true,
            style: { display: "inline-flex", alignItems: "center", color: "var(--ink-3)" },
          },
          h(
            "svg",
            {
              width: 11,
              height: 11,
              viewBox: "0 0 16 16",
              fill: "none",
              stroke: "currentColor",
              strokeWidth: 1.5,
              strokeLinecap: "round",
              strokeLinejoin: "round",
            },
            h("rect", { x: 3, y: 7, width: 10, height: 7, rx: 1.5 }),
            h("path", { d: "M5.5 7V5a2.5 2.5 0 0 1 5 0v2" }),
          ),
        )
      : null,
  );
}

export const Row = memo(function Row(props: RowProps) {
  return Platform.OS === "web" ? WebRow(props) : <NativeRow {...props} />;
});

const NativeRow = memo(function NativeRow({
  inert = false,
  id,
  title,
  titleSuffix,
  titleMarks,
  noteLead,
  noteLeadTone = "accent",
  noteAction,
  tall = false,
  emphasis = false,
  quiet = false,
  note,
  selected = false,
  hovered = false,
  leading,
  trailing,
  onPress,
}: RowProps) {
  const [over, setOver] = useState(false);
  const lit = hovered || over;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityState={{ selected }}
      onPress={inert ? undefined : onPress}
      onHoverIn={() => setOver(true)}
      onHoverOut={() => setOver(false)}
      testID={id ? `row-${id}` : undefined}
      nativeID={id ? `row-${id}` : undefined}
      style={[styles.row, { minHeight: rowHeight(note, tall) }, lit && HOVER, selected && SELECTED]}
    >
      {leading ? (
        <View testID={id ? `row-${id}-leading` : undefined} style={styles.leading}>
          {leading}
        </View>
      ) : null}
      <View style={styles.text}>
        {titleSuffix || titleMarks ? (
          <View style={styles.titleLine}>
            <Text
              numberOfLines={1}
              style={[styles.title, styles.titleMain, emphasis && BOLD, quiet && !emphasis && QUIET]}
            >
              {title}
            </Text>
            {titleSuffix ? (
              <Text numberOfLines={1} testID={id ? `row-${id}-suffix` : undefined} style={styles.suffix}>
                {titleSuffix}
              </Text>
            ) : null}
            {titleMarks ? (
              <View testID={id ? `row-${id}-marks` : undefined} style={styles.marks}>
                {titleMarks}
              </View>
            ) : null}
          </View>
        ) : (
          <Text numberOfLines={1} style={[styles.title, emphasis && BOLD]}>
            {title}
          </Text>
        )}
        {note ? (
          <Text numberOfLines={tall ? 2 : 1} style={styles.note}>
            {noteLead ? (
              <>
                <Text
                  testID={id ? `row-${id}-notelead` : undefined}
                  style={noteLeadTone === "warning" ? NOTE_LEAD_WARN : NOTE_LEAD}
                >
                  {noteLead}
                </Text>
                {" \u00b7 "}
              </>
            ) : null}
            {note}
            {noteAction ? (
              <Text
                accessibilityRole="button"
                testID={noteAction.testID}
                onPress={noteAction.onPress}
                style={NOTE_LEAD}
              >
                {` \u00b7 ${noteAction.label}`}
              </Text>
            ) : null}
          </Text>
        ) : null}
      </View>
      {trailing ? (
        <View testID={id ? `row-${id}-trailing` : undefined} style={styles.trailing}>
          {trailing}
        </View>
      ) : null}
    </Pressable>
  );
});

// Plain objects (not StyleSheet ids) so the painted token is visible in the element's inline style.
const HOVER = { backgroundColor: "var(--hover)" };
const HOVER_ACCENT = { backgroundColor: "var(--accent)" };
const NOTE_LEAD = { color: "var(--accent)", fontWeight: "500" as const };
const NOTE_LEAD_WARN = { color: "var(--warn)", fontWeight: "500" as const };
const BOLD = { fontWeight: "600" as const };
const QUIET = { color: "var(--ink-2)" as string };
const SELECTED = { backgroundColor: "var(--sel)" };

const styles = StyleSheet.create({
  row: { width: "100%", flexDirection: "row", alignItems: "center", paddingHorizontal: 8, borderRadius: 11 },
  leading: { flexShrink: 0, flexDirection: "row", alignItems: "center", justifyContent: "center" },
  trailing: { flexShrink: 0, flexDirection: "row", alignItems: "center", marginLeft: 8 },
  text: { flex: 1, minWidth: 0, justifyContent: "center" },
  title: { color: "var(--ink)" as string, fontSize: 13, lineHeight: 18 },
  titleLine: { flexDirection: "row", alignItems: "baseline", minWidth: 0, gap: 6 },
  titleMain: { flexShrink: 0, maxWidth: "70%" },
  suffix: { flexShrink: 1, color: "var(--ink-3)" as string, fontSize: 12, lineHeight: 18 },
  marks: { flexShrink: 0, flexDirection: "row", alignItems: "center", gap: 4 },
  note: { color: "var(--ink-3)" as string, fontSize: 11.5, lineHeight: 16 },
});

/** The quick actions of a row, drawn only while the pointer is over the row or focus is inside it (always on a touch screen): the row at rest shows its mark, not a row of buttons. Put it in `trailing`.
 *  Off the web there is no hover, so the children draw as they are. */
export function RowActions({ children }: { children: ReactNode }): ReactElement {
  if (Platform.OS !== "web") return <>{children}</>;
  return createElement(
    "span",
    { className: "vyre-hover-act", style: { display: "inline-flex", alignItems: "center" } },
    children,
  );
}
