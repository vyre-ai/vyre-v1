// The builder as one calm page (design 2.5), drawn from story()'s model: the head (name, state in words, Test, one primary), the bars, then When and the numbered sentences. A missing thing is one orange line with
// one button, in place. Nothing here saves or runs: every press goes out through `on`, and the page's owner decides.
import { useState } from "react";
import type { ReactElement } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useCannotHover } from "../../../../../../ui/src/Row/rowhover.ts";
import { AppLogo } from "../../../../../../ui/src/AppLogo/index.tsx";
import { glyphOf, tintOf } from "../picker/glyphs.ts";
import type { Sentence, Story } from "../story/model.ts";
import { look } from "./look.ts";
import { Glyph } from "../canvas/icons.tsx";
import type { IconKey } from "../canvas/model.ts";

export type StoryAction =
  | "bar"
  | "need"
  | "open"
  | "add"
  | "test"
  | "primary"
  | "secondary"
  | "ask"
  | "insert"
  | "rowmenu"
  | "trigger"
  | "blocked";

function Btn({
  id,
  label,
  kind,
  disabled,
  onPress,
}: {
  id: string;
  label: string;
  kind: "primary" | "quiet" | "outlined";
  disabled?: boolean;
  onPress(): void;
}): ReactElement {
  return (
    <Pressable
      testID={id}
      accessibilityRole="button"
      accessibilityState={{ disabled: disabled === true }}
      disabled={disabled === true}
      onPress={onPress}
      style={[
        look.btn,
        kind === "primary" ? look.primary : kind === "outlined" ? look.outlined : null,
        disabled ? s.off : null,
      ]}
    >
      <Text style={kind === "primary" ? look.primaryText : look.btnText}>{label}</Text>
    </Pressable>
  );
}

function SentenceText({ sentence }: { sentence: Sentence }): ReactElement {
  return (
    <Text style={s.sentence}>
      {sentence.parts.map((p, i) =>
        p.t === "text" ? (
          p.v
        ) : p.t === "blank" ? (
          <Text key={i} style={look.quiet}>
            {"…"}
          </Text>
        ) : (
          // the pill is one inline box with a fixed 14 px icon cell, so an icon never changes the row's height
          <View key={i} accessibilityHint={p.tip} style={s.pill}>
            {p.icon ? (
              <View style={s.pillIcon}>
                <Glyph name={p.icon as IconKey} size={12} color="var(--accent)" />
              </View>
            ) : null}
            <Text style={s.chip}>{p.label}</Text>
          </View>
        ),
      )}
    </Text>
  );
}

export function StoryActions({
  story,
  on,
  readOnly = false,
}: {
  story: Story;
  on(action: StoryAction, id?: string, e?: unknown): void;
  /** A person who may not edit sees no Turn on, Turn off or Run now: nothing is shown that they cannot press. */
  readOnly?: boolean;
}): ReactElement {
  const h = story.head;
  return (
    <>
      <Btn id="sv-ask" label="Ask Vyre" kind="outlined" onPress={() => on("ask")} />
      {h.test ? <Btn id="sv-test" label="Test" kind="quiet" onPress={() => on("test")} /> : null}
      {h.secondary && !readOnly ? (
        <Btn id="sv-secondary" label={h.secondary.label} kind="quiet" onPress={() => on("secondary")} />
      ) : null}
      {h.primary && !readOnly ? (
        <Btn
          id="sv-primary"
          label={h.primary.label}
          kind="primary"
          disabled={h.primary.disabled === true}
          onPress={() => on("primary")}
        />
      ) : null}
    </>
  );
}

export function StoryView({
  story,
  on,
  headless = false,
  readOnly = false,
}: {
  story: Story;
  on(action: StoryAction, id?: string, e?: unknown): void;
  /** The page draws the head (title, state, buttons) itself. */
  headless?: boolean;
  /** No "+" and no Add a step for a person who may not edit. */
  readOnly?: boolean;
}): ReactElement {
  // the row's "..." shows on hover and on keyboard focus only
  const [hot, setHot] = useState<string | null>(null);
  const noHover = useCannotHover();
  const h = story.head;
  return (
    <View style={s.page} testID="story">
      {headless ? null : (
        <View style={s.headRow}>
          <View style={s.grow}>
            <Text style={s.name}>{h.name}</Text>
            <Text style={look.quiet}>{h.state}</Text>
          </View>
          <StoryActions story={story} on={on} />
        </View>
      )}
      {story.sentence ? (
        <Text testID="sv-sentence" style={s.say}>
          {story.sentence}
        </Text>
      ) : null}
      {story.blocked ? (
        <View style={s.blocked} testID="sv-blocked">
          <Text style={[look.warn, s.grow]}>{story.blocked.line}</Text>
          {readOnly ? null : (
            <Btn id="sv-blocked-fix" label={story.blocked.button} kind="outlined" onPress={() => on("blocked")} />
          )}
        </View>
      ) : null}
      {/* ui-rows-lint: not a list (the bars above the steps) */}
      {story.bars.map((b) => (
        <View key={b.kind} style={s.bar}>
          <Text style={[s.grow, s.barText]}>{b.text}</Text>
          {/* ui-rows-lint: not a list (the buttons of one bar) */}
          {b.actions.map((a, i) => (
            <Btn
              key={a}
              id={`sv-bar-${a}`}
              label={a}
              kind={i === b.actions.length - 1 ? "primary" : "quiet"}
              onPress={() => on("bar", a)}
            />
          ))}
        </View>
      ))}
      <ScrollView contentContainerStyle={s.rows}>
        {!readOnly && !story.rows.some((r) => r.kind === "trigger") ? (
          <Pressable
            testID="sv-choose-trigger"
            accessibilityRole="button"
            onPress={(e) => on("trigger", undefined, e)}
            style={s.row}
          >
            <Text style={[s.no, s.when]}>When</Text>
            <Text style={s.sentence}>Choose what starts this</Text>
          </Pressable>
        ) : null}
        {/* ui-rows-lint: not a list (sentence rows with inline data chips; a Row title is plain text) */}
        {story.rows.map((r) => {
          if (r.kind === "label" || r.kind === "head")
            return (
              <Text
                key={`l-${r.kind === "head" ? r.text : r.label}-${r.depth}`}
                style={[look.quiet, { marginLeft: 8 + r.depth * 20 }]}
              >
                {r.kind === "head" ? r.text : r.label}
              </Text>
            );
          const split = r.kind === "trigger" ? splitHead(r.sentence) : null;
          return (
            <View key={r.id}>
              <Pressable
                testID={`sv-step-${r.id}`}
                accessibilityRole="button"
                onPress={() => on("open", r.id)}
                {...{ onMouseEnter: () => setHot(r.id), onMouseLeave: () => setHot(null) }}
                onFocus={() => setHot(r.id)}
                style={[
                  s.row,
                  r.kind === "step" ? { marginLeft: r.depth * 20 } : null,
                  r.kind === "step" && r.proposed ? s.proposed : null,
                ]}
              >
                <Text style={[s.no, r.kind === "trigger" ? s.when : null]}>
                  {r.kind === "trigger" ? r.label : String(r.number)}
                </Text>
                <AppLogo
                  app={r.app.id}
                  name={r.app.name}
                  size={32}
                  glyph={glyphOf({ app: r.app.id, name: r.app.name })}
                  tint={tintOf({ app: r.app.id, name: r.app.name })}
                />
                <View style={s.grow}>
                  {split ? (
                    <>
                      <Text style={s.sentence}>{split.head}</Text>
                      {split.rest ? <Text style={look.quiet}>{split.rest}</Text> : null}
                    </>
                  ) : (
                    <SentenceText sentence={r.sentence} />
                  )}
                  {r.kind === "step" && r.need ? (
                    <View style={s.needRow}>
                      {story.tests[r.id]?.mark === "stopped" ? <Text style={look.warn}>Stopped here</Text> : null}
                      {/* the line and the button say the same thing when the line is the action itself: say it once, on the button */}
                      {r.need.line.trim().toLowerCase() === r.need.button.trim().toLowerCase() ? null : (
                        <Text style={[look.warn, { flexShrink: 1 }]}>{r.need.line}</Text>
                      )}
                      <Btn
                        id={`sv-need-${r.id}`}
                        label={r.need.button}
                        kind="outlined"
                        onPress={() => on("need", r.id)}
                      />
                    </View>
                  ) : r.kind === "step" && story.tests[r.id] ? (
                    <View testID={`sv-test-${r.id}`}>
                      <Text style={story.tests[r.id]!.mark === "stopped" ? look.warn : look.quiet}>
                        {story.tests[r.id]!.mark === "skipped"
                          ? "Not reached"
                          : `${story.tests[r.id]!.tag ? `${story.tests[r.id]!.tag}. ` : ""}${story.tests[r.id]!.line ?? ""}`}
                      </Text>
                      {/* ui-rows-lint: not a list (the real values this step was given or made in the test) */}
                      {story.tests[r.id]!.values.map(([k, v]) => (
                        <Text key={k} style={look.quiet}>{`${k}: ${v}`}</Text>
                      ))}
                    </View>
                  ) : r.kind === "step" && (r.action !== "" || r.proposed) ? (
                    <Text style={look.quiet}>
                      {r.proposed ? [r.action, "proposed"].filter(Boolean).join(" · ") : r.action}
                    </Text>
                  ) : null}
                </View>
                {!readOnly && r.kind === "step" ? (
                  <Pressable
                    testID={`sv-row-menu-${r.id}`}
                    accessibilityRole="button"
                    accessibilityLabel="Step options"
                    onPress={(e) => on("rowmenu", r.id, e)}
                    onFocus={() => setHot(r.id)}
                    onBlur={() => setHot(null)}
                    style={[s.more, { opacity: hot === r.id || noHover ? 1 : 0 }]}
                  >
                    <Text style={look.quiet}>{"…"}</Text>
                  </Pressable>
                ) : null}
              </Pressable>
              {!readOnly && story.slots.includes(r.id) ? (
                <Pressable
                  testID={`sv-slot-${r.id}`}
                  accessibilityRole="button"
                  accessibilityLabel="Add a step here"
                  onPress={(e) => on("insert", r.id, e)}
                  style={s.slot}
                >
                  <View style={s.slotLine}>
                    <View style={s.slotDot}>
                      <Text style={s.slotPlus}>+</Text>
                    </View>
                  </View>
                </Pressable>
              ) : null}
            </View>
          );
        })}
        {readOnly ? null : (
          <Pressable testID="sv-add" accessibilityRole="button" onPress={(e) => on("add", undefined, e)} style={s.add}>
            <Text style={s.addPlus}>+</Text>
            <Text style={look.quiet}>Add a step</Text>
          </Pressable>
        )}
      </ScrollView>
    </View>
  );
}

/** "A form is submitted: Intake questionnaire" reads as the head, then the detail quiet under it. */
function splitHead(sentence: Sentence): { head: string; rest: string } {
  const at = sentence.text.indexOf(": ");
  return at < 0
    ? { head: sentence.text, rest: "" }
    : { head: sentence.text.slice(0, at), rest: sentence.text.slice(at + 2) };
}

const s = StyleSheet.create({
  // flex and minHeight 0: the rows scroll inside this frame; without them the frame grew to the rows and the window clipped the page
  page: { flex: 1, minHeight: 0, gap: 12, padding: 16, maxWidth: 760, width: "100%", alignSelf: "center" },
  pad: { paddingHorizontal: 16 },
  headRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  name: { fontSize: 17, fontWeight: "600", color: "var(--ink)" as string },
  say: { fontSize: 15, lineHeight: 22, color: "var(--ink-2)" as string, maxWidth: 560 },
  blocked: { flexDirection: "row", alignItems: "center", gap: 12 },
  grow: { flex: 1, minWidth: 0, gap: 2 },
  sentence: { fontSize: 15, lineHeight: 22, color: "var(--ink)" as string },
  barText: { fontSize: 14, color: "var(--ink)" as string },
  pill: {
    display: "inline-flex" as unknown as undefined,
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    height: 22,
    paddingHorizontal: 6,
    borderRadius: 7,
    backgroundColor: "var(--accent-wash)" as string,
    marginHorizontal: 2,
    verticalAlign: "middle" as unknown as undefined,
  },
  pillIcon: { width: 14, height: 14, alignItems: "center", justifyContent: "center" },
  chip: {
    fontSize: 13.5,
    fontWeight: "500",
    color: "var(--accent)" as string,
  },
  needRow: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 4 },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 10,
    borderRadius: 12,
    backgroundColor: "var(--accent-wash)" as string,
    borderWidth: 1,
    borderColor: "var(--accent-line)" as string,
  },
  rows: { gap: 10 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 14,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: "var(--line)" as string,
    backgroundColor: "var(--raised)" as string,
  },
  proposed: { borderStyle: "dashed", borderColor: "var(--accent-line)" as string },
  no: { width: 36, fontSize: 13, color: "var(--ink-3)" as string, textAlign: "center" },
  when: { width: 48, fontWeight: "600", color: "var(--accent)" as string },
  slot: { height: 22, justifyContent: "center", paddingLeft: 12 },
  slotLine: { flexDirection: "row", alignItems: "center", paddingLeft: 10 },
  slotDot: {
    width: 16,
    height: 16,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "var(--line)" as string,
    alignItems: "center",
    justifyContent: "center",
  },
  slotPlus: { fontSize: 12, lineHeight: 14, color: "var(--ink-3)" as string },
  more: { paddingHorizontal: 8, paddingVertical: 2 },
  add: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8, paddingHorizontal: 12 },
  addPlus: { width: 36, textAlign: "center", fontSize: 18, color: "var(--ink-3)" as string },
  off: { opacity: 0.45 },
});
