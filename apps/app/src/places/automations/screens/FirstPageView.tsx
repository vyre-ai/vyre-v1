// The first page of Automations (design 2.3), drawn from firstPage()'s model: the head, Needs you cards with their fix, at most one suggestion, one Today line, then the ways in. No line explains the page.
import type { ReactElement, ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { AppLogo } from "../../../../../../ui/src/AppLogo/index.tsx";
import { States } from "../../../../../../ui/src/States/index.tsx";
import { When } from "../../../../../../ui/src/Time/index.tsx";
import { glyphOf, tintOf } from "../picker/glyphs.ts";
import type { FirstPage } from "../first/model.ts";
import { look } from "./look.ts";

export interface FirstPageViewProps {
  page: FirstPage;
  /** Now, for the "since when" line of a card. */
  now: number;
  /** "5 on, 2 need you": the count line under the title. */
  summary?: string;
  onFix(needId: string): void;
  onSeeRun(runId: string): void;
  onSetUp(suggestionId: string): void;
  onNotNow(suggestionId: string): void;
  onNew(): void;
  /** No automation exists yet and nothing needs a look: the page is one empty state with one button. */
  blank?: boolean;
  onExamples(): void;
  onAllRuns(): void;
  onAsk?(): void;
  /** One plain line when something the person pressed did not work. */
  note?: string | null;
  /** More things that need him, drawn under the cards (schedule recovery requests). */
  extra?: ReactNode;
  /** Automations waiting for his approval: a card each with Allow and Deny, drawn first under Needs you. */
  approvals?: ReactNode;
  /** Automations that are missing something before they can be turned on (rc.41): a card each, with what is missing in one sentence and its one button. */
  notReady?: readonly { id: string; name: string; line: string; button: "Connect" | "Fix" }[];
  onOpen?(automationId: string): void;
  onReady?(automationId: string): void;
}

function Btn({
  id,
  label,
  kind,
  onPress,
}: {
  id: string;
  label: string;
  kind: "primary" | "quiet" | "outlined";
  onPress(): void;
}): ReactElement {
  return (
    <Pressable
      testID={id}
      accessibilityRole="button"
      onPress={onPress}
      style={[look.btn, kind === "primary" ? look.primary : kind === "outlined" ? look.outlined : null]}
    >
      <Text style={kind === "primary" ? look.primaryText : look.btnText}>{label}</Text>
    </Pressable>
  );
}

export function FirstPageView(p: FirstPageViewProps): ReactElement {
  const { needs, suggestion, today } = p.page;
  return (
    <View style={s.page} testID="first-page">
      <View style={s.head}>
        <View style={s.grow}>
          <Text accessibilityRole="header" style={s.h1}>
            Automations
          </Text>
          {p.summary ? <Text style={look.quiet}>{p.summary}</Text> : null}
        </View>
        {p.onAsk ? <Btn id="fp-ask" label="Ask Vyre" kind="quiet" onPress={p.onAsk} /> : null}
        <Btn id="fp-new" label="New automation" kind="primary" onPress={p.onNew} />
      </View>
      {p.blank && needs.length === 0 && !suggestion && !(p.notReady?.length ?? 0) ? (
        <View style={s.blank} testID="first-page-empty">
          {p.note ? (
            <Text testID="fp-note" accessibilityRole="alert" style={[look.warn, s.note]}>
              {p.note}
            </Text>
          ) : null}
          <States
            kind="empty"
            title="No automations yet"
            icon="bolt"
            action={{ label: "Start from an example", onPress: p.onExamples, testID: "fp-examples" }}
          />
        </View>
      ) : (
        <ScrollView contentContainerStyle={s.col}>
          {p.note ? (
            <Text testID="fp-note" style={look.warn}>
              {p.note}
            </Text>
          ) : null}
          {needs.length > 0 || p.approvals ? <Text style={look.heading}>Needs you</Text> : null}
          {p.approvals}
          {/* ui-rows-lint: not a list (Needs you cards, each with its own fix) */}
          {needs.map((n) => (
            <View key={n.id} style={look.card}>
              <AppLogo
                app={n.app ?? "vyre:logic"}
                name={n.automation}
                size={32}
                glyph={glyphOf({ app: n.app ?? "vyre:logic", name: n.automation })}
                tint={tintOf({ app: n.app ?? "vyre:logic", name: n.automation })}
              />
              <View style={s.grow}>
                <Text style={look.title}>{n.automation}</Text>
                <Text style={[look.body, { color: "var(--ink-2)" }]}>{n.why}</Text>
                <When at={n.at} now={p.now} testID={`fp-when-${n.id}`} style={look.quiet} />
              </View>
              {n.runId ? (
                <Btn
                  id={`fp-run-${n.id}`}
                  label={n.fix.kind === "approve" ? "Look first" : "See the run"}
                  kind="quiet"
                  onPress={() => p.onSeeRun(n.runId!)}
                />
              ) : null}
              <Btn id={`fp-fix-${n.id}`} label={n.fix.label} kind="primary" onPress={() => p.onFix(n.id)} />
            </View>
          ))}
          {p.extra}
          {suggestion ? (
            <>
              <Text style={[look.heading, s.gap]}>Suggested</Text>
              <View style={look.card}>
                <AppLogo app={suggestion.app.id} name={suggestion.app.name} size={32} />
                <View style={s.grow}>
                  <Text style={look.title}>{suggestion.title}</Text>
                  <Text style={look.body}>{suggestion.quiet}</Text>
                </View>
                <Btn
                  id={`fp-notnow-${suggestion.id}`}
                  label={suggestion.dismiss}
                  kind="quiet"
                  onPress={() => p.onNotNow(suggestion.id)}
                />
                <Btn
                  id={`fp-setup-${suggestion.id}`}
                  label={suggestion.action}
                  kind="primary"
                  onPress={() => p.onSetUp(suggestion.id)}
                />
              </View>
            </>
          ) : null}
          {p.notReady && p.notReady.length > 0 ? (
            <>
              <Text style={[look.heading, s.gap]}>Not ready to turn on</Text>
              {/* ui-rows-lint: not a list (cards, each with its own one button) */}
              {p.notReady.map((n) => (
                <View key={n.id} style={look.card} testID={`fp-notready-${n.id}`}>
                  <AppLogo
                    app="vyre:logic"
                    name={n.name}
                    size={32}
                    glyph={glyphOf({ app: "vyre:logic", name: n.name })}
                    tint={tintOf({ app: "vyre:logic", name: n.name })}
                  />
                  <View style={s.grow}>
                    <Text style={look.title}>{n.name}</Text>
                    <Text style={[look.body, { color: "var(--ink-2)" }]}>{n.line}</Text>
                  </View>
                  <Btn id={`fp-open-${n.id}`} label="Open" kind="quiet" onPress={() => p.onOpen?.(n.id)} />
                  <Btn id={`fp-ready-${n.id}`} label={n.button} kind="primary" onPress={() => p.onReady?.(n.id)} />
                </View>
              ))}
            </>
          ) : null}
          <Text style={[look.heading, s.gap]}>{today.head}</Text>
          <Text style={look.body}>
            {today.parts.map((x, i) =>
              x.t === "link" ? (
                <Text
                  key={i}
                  testID="fp-today-run"
                  accessibilityRole="link"
                  onPress={() => p.onSeeRun(x.runId)}
                  style={s.link}
                >
                  {x.v}
                </Text>
              ) : (
                x.v
              ),
            )}
          </Text>
          <View style={s.ways}>
            <Btn id="fp-examples" label="Start from an example" kind="outlined" onPress={p.onExamples} />
            <Btn id="fp-allruns" label="All runs" kind="outlined" onPress={p.onAllRuns} />
          </View>
        </ScrollView>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  blank: { flex: 1, alignItems: "center", justifyContent: "center" },
  note: { maxWidth: 420, textAlign: "center", paddingHorizontal: 16 },
  page: { flex: 1, width: "100%" },
  head: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 16,
    paddingTop: 16,
    paddingBottom: 8,
  },
  h1: { fontSize: 17, fontWeight: "600", color: "var(--ink)" as string },
  grow: { flex: 1, minWidth: 0, gap: 2 },
  col: { gap: 10, paddingVertical: 24, paddingHorizontal: 16, maxWidth: 690, width: "100%", alignSelf: "center" },
  gap: { marginTop: 14 },
  link: { color: "var(--accent)" as string, textDecorationLine: "underline" },
  ways: { flexDirection: "row", gap: 8, flexWrap: "wrap", marginTop: 10 },
});
