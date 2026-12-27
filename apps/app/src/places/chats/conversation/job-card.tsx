// The job an automation gave an agent, as the first thing in that job's chat. The message holds the whole brief (the agent reads it); a person gets the job in one line and the rest closed.
import { useState } from "react";
import type { ReactElement } from "react";
import { StyleSheet, Text, View } from "react-native";
import { RADIUS } from "../../../../../../ui/src/tokens/calm.ts";
import { readBrief } from "../../../../../../lib/job-brief.ts";
import { Fold } from "./parts.tsx";

export const isJobBrief = (b: { type: string }): boolean => b.type === "job_brief";

export function JobCard({ id, body, goal: job, time }: { id: string; body: string; goal: string; time: string }): ReactElement {
  const [open, setOpen] = useState(false);
  const { goal, details } = readBrief(body, job);
  return (
    <View testID={`job-${id}`} style={s.card}>
      <Text style={s.head}>{`Job from an automation · ${time}`}</Text>
      <Text selectable style={s.goal}>
        {goal}
      </Text>
      {details === "" ? null : (
        <Fold label="Details" open={open} onToggle={() => setOpen(!open)} testID={`job-details-${id}`}>
          <Text selectable style={s.details}>
            {details}
          </Text>
        </Fold>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  card: {
    alignSelf: "stretch",
    marginVertical: 8,
    padding: 12,
    gap: 6,
    borderRadius: RADIUS,
    borderWidth: 1,
    borderColor: "var(--line)" as string,
  },
  head: { fontSize: 12, color: "var(--ink-3)" as string },
  goal: { fontSize: 14, lineHeight: 21, color: "var(--ink)" as string },
  details: { fontSize: 13, lineHeight: 19, color: "var(--ink-3)" as string },
});
