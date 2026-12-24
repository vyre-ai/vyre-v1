// The turns being written in a thread, from the frames of the `session.turns` stream, and the one line the room shows for them.
export interface TurnNow {
  by: string;
  text: string;
  step: string;
}

/** One frame: start, text (everything so far), step, end. Returns "ended" when a turn has finished (the saved message is then read), "changed" when the turns changed, "ignored" otherwise. */
export function applyTurn(turns: Map<string, TurnNow>, f: unknown): "ended" | "changed" | "ignored" {
  if (!f || typeof f !== "object") return "ignored";
  const m = f as { type?: string; turnId?: string; agentId?: string; text?: string; steps?: { name: string; state: string; detail?: string }[] };
  const id = String(m.turnId ?? "");
  if (!id) return "ignored";
  if (m.type === "start") turns.set(id, { by: String(m.agentId ?? ""), text: "", step: "" });
  else if (m.type === "text") turns.set(id, { by: turns.get(id)?.by ?? String(m.agentId ?? ""), text: String(m.text ?? ""), step: turns.get(id)?.step ?? "" });
  else if (m.type === "step") {
    const t = turns.get(id);
    const live = (m.steps ?? []).filter((s) => s.state === "live").pop();
    if (t) t.step = live ? (live.detail ? live.name + " " + live.detail : live.name) : "";
  } else if (m.type === "end") {
    turns.delete(id);
    return "ended";
  } else return "ignored";
  return "changed";
}

/** The words a turn has written so far, else who is writing and what it is on, else what the live turns read said. */
export function liveLine(turns: Map<string, TurnNow>, read: { by: string; text: string } | null, nameOf: (id: string) => string): { by: string; text: string } | null {
  const t = [...turns.values()][0];
  return t ? { by: t.by, text: t.text || nameOf(t.by) + " is writing" + (t.step ? ": " + t.step : "") } : read;
}

/** The live line's state: the turns being written (from the stream) and what the live turns read last said. `onLine` hears every change of the line; `onEnded` hears a turn finish. */
export function createLive(nameOf: (id: string) => string, onLine: (l: { by: string; text: string } | null) => void, onEnded: (thread: string) => void) {
  const turns = new Map<string, TurnNow>();
  let read: { by: string; text: string } | null = null;
  let shown = "";
  /** Tells `onLine` only when the line is different from the one before. */
  const line = (): void => {
    const l = liveLine(turns, read, nameOf);
    if (JSON.stringify(l) === shown) return;
    shown = JSON.stringify(l);
    onLine(l);
  };
  return {
    frame(f: unknown, thread: string): void {
      const r = applyTurn(turns, f);
      if (r === "ignored") return;
      if (r === "ended") onEnded(thread);
      line();
    },
    read(v: { by: string; text: string } | null): void {
      read = v;
      line();
    },
    reset(): void {
      turns.clear();
      shown = "null";
      read = null;
    },
    line,
  };
}
