// Goals: every goal the person can open, as a list in its own tab, with New goal as one action on it (the Goals head of the sidebar opens this; it does not make a goal by itself).
// An empty list says what a goal is and offers New goal. The New goal sheet is the sidebar's own sheet: a goal made here opens, a draft the person starts.
import { useState } from "react";
import type { ReactElement } from "react";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { Quiet } from "../../../../../../ui/src/States/Quiet.tsx";
import type { Changes } from "../conversation/use-follow.ts";
import { TextButton } from "../conversation/parts.tsx";
import { useGoals } from "./data.ts";
import type { Call } from "./data.ts";
import { GoalRow } from "./GoalRow.tsx";
import { NewGoalSheet } from "./NewGoalSheet.tsx";
import { sidebarGoals } from "./model.ts";

export interface GoalsPageProps {
  call: Call;
  changes: Changes | undefined;
  now: number;
  me: string;
  nameOf(id: string): string;
  openGoal(goalId: string): void;
  agents: readonly { agentId: string; name: string }[];
  assistantId: string;
}

export function GoalsPage({ call, changes, now, me, nameOf, openGoal, agents, assistantId }: GoalsPageProps): ReactElement {
  const { state, reload } = useGoals(call, changes);
  const [sheet, setSheet] = useState(false);
  const goals = state.status === "ready" ? sidebarGoals(state.data, now) : [];
  return (
    <ScrollView testID="goals-page" contentContainerStyle={st.page}>
      <View style={st.head}>
        <Text accessibilityRole="header" style={st.h1}>
          Goals
        </Text>
        <TextButton label="New goal" testID="goals-new" onPress={() => setSheet(true)} />
      </View>
      {state.status === "loading" ? <Quiet /> : null}
      {state.status === "error" ? (
        <View style={st.line}>
          <Text style={st.quiet}>Goals could not be loaded.</Text>
          <TextButton link label="Try again" testID="goals-retry" onPress={reload} />
        </View>
      ) : null}
      {state.status === "ready" && goals.length === 0 ? (
        <View testID="goals-empty">
          <Text style={st.quiet}>No goals yet.</Text>
          <Text style={st.quiet}>A goal is an outcome you give an agent: it plans the work, reports on it and asks you when it needs you.</Text>
        </View>
      ) : null}
      {/* ui-rows-lint: not a list (each GoalRow draws a ui/Row) */}
      {goals.map((g) => (
        <GoalRow key={g.id} goal={g} selected={false} hovered={false} now={now} me={me} leadName={nameOf(g.leadAgentId)} onPress={() => openGoal(g.id)} />
      ))}
      {sheet ? (
        <NewGoalSheet
          agents={agents}
          assistantId={assistantId}
          onClose={() => setSheet(false)}
          onCreated={(id) => {
            setSheet(false);
            openGoal(id);
          }}
          create={async (input) => ((await call("goals.create", input)) as { goal: { id: string } }).goal.id}
        />
      ) : null}
    </ScrollView>
  );
}

const st = StyleSheet.create({
  page: { maxWidth: 720, width: "100%", alignSelf: "center", paddingHorizontal: 24, paddingVertical: 28, gap: 8 },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginBottom: 12 },
  h1: { fontSize: 22, fontWeight: "600", color: "var(--ink)" as string },
  quiet: { fontSize: 14, color: "var(--ink-3)" as string, marginBottom: 6 },
  line: { flexDirection: "row", gap: 8, alignItems: "center" },
});
