// The model and the AI account the agent you are writing to answers with, in this chat: read when a chat opens, written when one is picked (engine.set_model).
import { usedModel } from "../recent-models.ts";
import type { SurfaceData } from "../surface.ts";
import type { Brain } from "./queries.ts";
import type { RoomState } from "./view.ts";

/** The lists for the two buttons under the message box. They are not waited for: the chat is there first. */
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

/** A pick is written at once, as the 1.0 app does it, so the next answer already uses it. What the server says afterwards is what stays on screen. */
export async function chooseBrain(data: SurfaceData, state: RoomState, kind: "model" | "account", id: string, redraw: () => void): Promise<void> {
  const thread = state.view?.thread.id;
  const agent = state.composer?.lead ?? "";
  if (kind === "model") {
    // the one left is remembered too, so going back to it is one press
    usedModel(state.model);
    usedModel(id);
    state.model = id;
  }
  else state.account = id;
  redraw();
  if (!thread) return;
  const provider = (kind === "model" ? state.composer?.models.find((m) => m.id === id) : state.composer?.accounts.find((a) => a.id === id))?.provider;
  try {
    await data.act("room.brain.set", { thread, agent, ...(kind === "model" ? { model: id, account: state.account } : { account: id }), ...(provider ? { provider } : {}) });
  } finally {
    await readBrain(data, state, redraw);
  }
}
