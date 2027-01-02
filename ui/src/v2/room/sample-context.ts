// Made-up figures for the context page, for two sample chats: one short, one very long. Sample numbers, not measured.
import type { ContextMap, ContextPart } from "./context-mountain.ts";
import type { WorkTruth } from "./work-truth.ts";

const PARTS: Array<Omit<ContextPart, "series">> = [
  { id: "own", name: "Claude\u2019s own instructions", note: "Set by the company that makes the model. Vyre cannot list what is in it." },
  { id: "vyre", name: "Vyre\u2019s instructions", items: [{ name: "Who the agent is and how it works", tokens: 2000 }, { name: "Rules of this team", tokens: 1000 }, { name: "What it may do here", tokens: 1000 }] },
  { id: "memory", name: "Memory and skills", items: [{ name: "What it remembers about you", tokens: 2000 }, { name: "Skill: Short letters in our own voice", tokens: 3000 }, { name: "1 note only Otto may open" }] },
  { id: "project", name: "Project, task and goal", items: [{ name: "Project: Outbound calls", tokens: 1000 }, { name: "Goal: 40 booked calls in March", tokens: 1000 }, { name: "Other chats in this project", tokens: 1000 }] },
  { id: "summary", name: "Summary of older messages", note: "What Vyre kept of the messages it folded. The messages are all still in the chat." },
  { id: "talk", name: "Messages", note: "What you and the agents wrote since then." },
  { id: "results", name: "Files and results", items: [{ name: "Prices 2026.pdf", tokens: 9000 }, { name: "tidewater.example, the pricing page", tokens: 6000 }, { name: "The list of 214 leads", tokens: 4000 }] },
];

/* own, vyre, memory, project, summary, talk, results at one point */
type Point = [number, number, number, number, number, number, number];
const map = (messages: number[], points: Point[], folds?: ContextMap["folds"], files?: ContextPart["items"]): ContextMap => ({
  messages,
  parts: PARTS.map((p) => (p.id === "results" && files ? { ...p, items: files } : p)).map((p, k) => ({ ...p, series: points.map((q) => q[k]!) })).filter((p) => p.series.some((v) => v > 0)),
  ...(folds ? { folds } : {}),
});

const short = map([1, 2, 3, 4, 5, 6], [
  [18000, 4000, 5000, 3000, 0, 300, 0],
  [18000, 4000, 5000, 3000, 0, 900, 4000],
  [18000, 4000, 5000, 3000, 0, 1500, 4000],
  [18000, 4000, 5000, 3000, 0, 2600, 13000],
  [18000, 4000, 5000, 3000, 0, 3400, 13000],
  [18000, 4000, 5000, 3000, 0, 4000, 19000],
]);

/** 870 messages with seven folds: what was said and read builds up, then falls back to a short summary. */
function longChat(): ContextMap {
  const messages: number[] = [];
  const points: Point[] = [];
  const folded = [120, 240, 360, 480, 600, 720, 840];
  const folds: NonNullable<ContextMap["folds"]> = [];
  let talk = 0;
  let results = 0;
  let summary = 0;
  let away = 0;
  for (let n = 1; n <= 870; n += 1) {
    if (folded.includes(n)) {
      const gone = talk + results;
      summary += summary ? 2000 : 3000;
      away += gone;
      folds.push({ at: messages.length, folded: gone, words: `At message ${n} Vyre folded the older messages: ${Math.round(gone / 1000)}k became a ${Math.round(summary / 1000)}k summary. You can still read them above.` });
      talk = 1000;
      results = 1000;
    }
    talk += 250 + ((n * 37) % 11) * 20;
    // long reads until the last fold, then a little: the chat is long, what is worked from is not
    results += (n % 9 === 0 ? 2500 + ((n * 13) % 7) * 500 : 80) * (n < 840 ? 1.8 : 1);
    messages.push(n);
    points.push([18000, 4000, 5000, 3000, summary, talk, results]);
  }
  const now = points.at(-1)!.reduce((a, b) => a + b, 0);
  const files = [{ name: "Prices 2026.pdf", tokens: 7000 }, { name: "tidewater.example, the pricing page", tokens: 5000 }, { name: "The list of 214 leads", tokens: 3000 }];
  return { ...map(messages, points, folds, files), tidied: folds.length, total: now + away };
}

const WINDOW = 1_000_000;
const MAPS: Record<string, ContextMap> = { th_ctx: short, th_ctxlong: longChat() };

/** The work answer of a sample chat that has context figures, else nothing. */
export function contextWork(thread: string): WorkTruth | null {
  const m = MAPS[thread.replace(/^c:/, "")];
  if (!m) return null;
  const used = m.parts.reduce((sum, p) => sum + (p.series.at(-1) ?? 0), 0);
  return { at: 0, now: true, done: true, missing: [], rows: [], plan: [], numbers: { agents: [{ agentId: "mira", model: "Claude Opus 5.6", context: { used, window: WINDOW }, contextMap: m }], accounts: [], othersBusy: [], computers: [] } };
}

export const isContextChat = (id: string): boolean => id.replace(/^c:/, "") in MAPS;
