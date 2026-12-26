// The model and the AI account the agent you are writing to answers with, in this chat: read when a chat opens, written when one is picked (engine.set_model).
import { usedModel } from "../recent-models.ts";
import type { SurfaceData } from "../surface.ts";
import type { Brain, Composer } from "./queries.ts";
import type { RoomState } from "./view.ts";

/** The lists for the AI button in the message box. They are not waited for: the chat is there first. */
export async function readBrain(data: SurfaceData, state: RoomState, redraw: () => void): Promise<void> {
  const thread = state.view?.thread.id;
  const agent = state.composer?.lead;
  if (!thread || state.guest || state.composer?.to) return;
  // another chat was opened, or another agent picked, while this was on its way: its answer is not this one
  const still = (): boolean => state.view?.thread.id === thread && state.composer?.lead === agent;
  const got = (await data.get("room.brain", { thread, agent: agent ?? "" }).catch(() => null)) as Brain | null;
  if (!got || !still() || !state.composer) return;
  state.composer = { ...state.composer, models: got.models, accounts: got.accounts };
  state.model = got.model;
  state.account = got.account;
  redraw();
}

/** The menu opens on the account in use. How much of each account's limit is used is asked then, and not waited for. */
export async function openAi(data: SurfaceData, state: RoomState, redraw: () => void): Promise<void> {
  const thread = state.view?.thread.id;
  const agent = state.composer?.lead ?? "";
  state.ai = { open: state.account, lists: {}, used: {} };
  if (!thread) return;
  const menu = state.ai;
  await Promise.all(
    (state.composer?.accounts ?? []).map(async (a) => {
      const used = (await data.get("room.ai.used", { thread, agent, account: a.id }).catch(() => null)) as { pct: number; resetsAt?: number } | null;
      if (!used || state.ai !== menu) return;
      menu.used[a.id] = used;
      redraw();
    }),
  );
}

/** Opening an account shows its models in place, and changes nothing else. */
export async function openAccount(data: SurfaceData, state: RoomState, id: string, redraw: () => void): Promise<void> {
  const menu = state.ai;
  const thread = state.view?.thread.id;
  if (!menu) return;
  menu.open = menu.open === id ? "" : id;
  delete state.picker;
  redraw();
  if (!thread || !menu.open || (id === state.account && state.composer?.models.length) || Array.isArray(menu.lists[id])) return;
  delete menu.lists[id];
  const got = (await data.get("room.ai.models", { thread, account: id }).catch(() => "failed")) as Composer["models"] | "failed";
  if (state.ai !== menu) return;
  menu.lists[id] = got;
  redraw();
}

/** One press picks the account and the model together. It is written at once, so the next answer already uses it; what the server says afterwards is what stays on screen. */
export async function chooseBrain(data: SurfaceData, state: RoomState, model: string, account: string, other: Composer["models"] | "failed" | undefined, redraw: () => void): Promise<void> {
  const thread = state.view?.thread.id;
  const agent = state.composer?.lead ?? "";
  const listed = account === state.account ? state.composer?.models : other;
  const models = Array.isArray(listed) ? listed : (state.composer?.models ?? []);
  // the one left is remembered too, so going back to it is one press
  usedModel(state.model);
  usedModel(model);
  state.model = model;
  if (account) state.account = account;
  if (state.composer) state.composer = { ...state.composer, models };
  redraw();
  if (!thread) return;
  const provider = models.find((m) => m.id === model)?.provider;
  try {
    await data.act("room.brain.set", { thread, agent, model, ...(account ? { account } : {}), ...(provider ? { provider } : {}) });
  } finally {
    await readBrain(data, state, redraw);
  }
}
