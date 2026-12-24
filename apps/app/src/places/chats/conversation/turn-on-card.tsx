// The question "Turn on your agents tools?" under an agent answer (modules/engine/handlers/turn-on.ts). It is the same task as in Needs you: the card reads it on every change in the Space, so an answer
// there closes it here. Only the agents owner can press it; a task this reader cannot open draws nothing.
import { useCallback, useEffect, useState } from "react";
import type { ReactElement } from "react";
import { StyleSheet, Text } from "react-native";
import { Card, CardActions, CardBody, CardDone, CardHead } from "../../../../../../ui/src/Card/index.tsx";
import type { CapMap } from "../../../../../../generated/types.ts";
import { useFollow } from "./use-follow.ts";
import type { ConversationData } from "./data.tsx";

type Task = CapMap["tasks.get"]["out"]["task"];

export function TurnOnCard({ taskId, data }: { taskId: string; data: Pick<ConversationData, "call" | "changes"> }): ReactElement | null {
  const [task, setTask] = useState<Task | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unread, setUnread] = useState(false);
  const load = useCallback(async () => {
    try {
      setTask(((await data.call("tasks.get", { taskId })) as CapMap["tasks.get"]["out"]).task);
      setUnread(false);
    } catch {
      // not this reader's question, or the link is down: with nothing read yet the card draws nothing, and the next change reads it again
      setUnread(true);
    }
  }, [data, taskId]);
  useEffect(() => void load(), [load]);
  const open = task !== null && task.state !== "done" && task.state !== "canceled";
  useFollow(data.changes, load, open);
  if (!task) return null;
  if (!open) return <CardDone testID={`turn-on-${taskId}`} ok={task.state === "done"} text={task.state === "done" ? "Tools turned on" : "Tools left off"} />;
  const turnOn = (): void => {
    setBusy(true);
    setError(null);
    void Promise.resolve(data.call("tasks.transition", { taskId, to: "done" }))
      .then(load)
      .catch(() => setError("Could not turn them on. Try again."))
      .finally(() => setBusy(false));
  };
  // the button says what the last line of the question says about Done
  const wants = (task.summary ?? "").split("\n").filter((l) => !l.startsWith("Pressing Done")).join("\n");
  return (
    <Card kind="decision" testID={`turn-on-${taskId}`} label={task.title}>
      <CardHead title={task.title} />
      <CardBody>
        <Text style={st.summary}>{wants}</Text>
      </CardBody>
      <CardActions primary={{ label: "Turn on", onPress: turnOn, testID: `turn-on-yes-${taskId}` }} busy={busy} error={error ?? (unread ? "Could not check for a newer answer." : null)} />
    </Card>
  );
}

const st = StyleSheet.create({ summary: { fontSize: 13, lineHeight: 19, color: "var(--ink-2)" } });
