// The Tasks page on the real product: the tasks module answers everything (who people are is the provider's own session.me and session.principals).
import type { LiveMaps } from "../provider/types.ts";
import { maps as shell, taskPlace } from "../shell/live.ts";
import type { Place, Row } from "./queries.ts";

type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v && typeof v === "object" ? (v as Rec) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number => (typeof v === "number" ? v : 0);

const rowOf = (raw: unknown): Row => {
  const t = rec(raw);
  const on = rec(t.assigned);
  const shared = on.kind === "group" || on.kind === "role";
  return {
    id: str(t.id),
    kind: str(t.kind),
    title: str(t.title),
    state: str(t.state),
    blocked: t.blocked === true,
    who: shared ? str(t.takenBy) : str(on.id),
    by: str(t.createdBy),
    ...(typeof t.due === "number" ? { due: t.due } : {}),
    createdAt: num(t.createdAt),
    updatedAt: num(t.updatedAt),
    yourTurn: t.yourTurn === true,
  };
};
export const rowsOf = (answer: unknown): Row[] => {
  const rows = rec(answer).rows;
  return Array.isArray(rows) ? rows.map(rowOf) : [];
};
export const placeOf = (answer: unknown): Place => {
  const t = rec(rec(answer).task);
  return { ...(str(t.title) ? { title: str(t.title) } : {}), text: str(t.summary) || str(t.why), open: taskPlace(t) };
};

const asked = (scope: "mine" | "given") => (i: unknown): unknown => ({ scope, ...(rec(i).done === true ? { done: true } : {}) });
const act = (action: "complete" | "reopen") => ({
  cap: "tasks.act",
  input: (i: unknown): unknown => ({ taskId: str(rec(i).id), action }),
  out: (a: unknown): unknown => ({ state: str(rec(rec(a).task).state) }),
});

export const maps: LiveMaps = {
  get: {
    "tasks.mine": { cap: "tasks.index", input: asked("mine"), out: rowsOf },
    "tasks.given": { cap: "tasks.index", input: asked("given"), out: rowsOf },
    "tasks.place": { cap: "tasks.get", input: (i) => ({ taskId: str(rec(i).id) }), out: placeOf },
    "tasks.asks": shell.get!["shell.asks"]!,
  },
  act: {
    "tasks.finish": act("complete"),
    "tasks.reopen": act("reopen"),
    "tasks.yes": shell.act!["shell.approve"]!,
    "tasks.no": shell.act!["shell.reject"]!,
    "tasks.accept": shell.act!["shell.decide"]!,
    "tasks.back": shell.act!["shell.decide.reject"]!,
  },
};
