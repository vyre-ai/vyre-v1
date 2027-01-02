// The model and the AI account the agent you are writing to answers with, in this chat: read when a chat opens, written when one is picked (engine.set_model).
import { usedModel } from "../recent-models.ts";
import type { SurfaceData } from "../surface.ts";
import type { Brain, Composer } from "./queries.ts";
import type { RoomState } from "./view.ts";
import { isEffort, levelsOf } from "./effort.ts";

/** The agent the menu is about: the one written to, else who answers when nobody leads. */
export const whose = (state: RoomState): string => {
  const c = state.composer;
  // the server was asked who answers: a lead that is somebody else's own Assistant does not
  return (c?.agentFor === c?.lead ? c?.agent : "") || c?.lead || "";
};

/** Who leads the project comes into a thread that has no lead. The box's own "lead" can be a guess (the only agent here), so it is not what the server is asked about. */
const projectLead = (state: RoomState): string => state.project?.lead ?? "";

/** The lists for the AI button in the message box. They are not waited for: the chat is there first. */
export async function readBrain(data: SurfaceData, state: RoomState, redraw: () => void): Promise<void> {
  const thread = state.view?.thread.id;
  const agent = state.composer?.lead;
  if (!thread || state.guest || state.composer?.to) return;
  // another chat was opened, or another agent picked, while this was on its way: its answer is not this one
  const still = (): boolean => state.view?.thread.id === thread && state.composer?.lead === agent;
  const ask = (wait?: true) => data.get("room.brain", { thread, agent: projectLead(state), ...(state.project?.main ? { main: state.project.main } : {}), ...(wait ? { wait } : {}) }).catch(() => "failed" as const) as Promise<Brain | null | "failed" | undefined>;
  const got = await ask();
  // the read failed: the menu keeps what it showed, and the next message or opening asks again
  if (got === "failed" || got === undefined || !still() || !state.composer) return;
  if (!got) {
    // nobody here to choose for any more: what was shown was about somebody else
    if (state.composer.agent) state.composer = { ...state.composer, agent: "", models: [], accounts: [] };
    state.effort = "";
    state.accountUsed = null;
    return redraw();
  }
  show(state, got, agent);
  redraw();
  if (!got.coming) return;
  // a new account's own list, with the model it uses, comes a moment later: asked once more, and dropped when something was picked meanwhile
  const full = await ask(true);
  if (!full || full === "failed" || !still() || !state.composer || state.model !== got.model || state.account !== got.account || state.effort !== (got.effort ?? "")) return;
  show(state, full, agent);
  redraw();
}

function show(state: RoomState, got: Brain, agent: string | undefined): void {
  if (!state.composer) return;
  state.composer = { ...state.composer, ...(got.agent ? { agent: got.agent, agentFor: agent ?? "" } : {}), models: got.models, accounts: got.accounts };
  state.model = got.model;
  state.account = got.account;
  state.effort = isEffort(got.effort) ? got.effort : "";
  state.accountUsed = got.used ? { account: got.account, ...got.used } : null;
}

/** After a message: with no lead of their own, a person's Assistant comes into the chat with it and answers from then on. The lists are read again only when somebody else answers than the menu is about. */
export async function brainAfterSaid(data: SurfaceData, state: RoomState, redraw: () => void): Promise<void> {
  const c = state.composer;
  const thread = state.view?.thread.id;
  if (!c || !thread || state.guest || c.to || (c.lead && c.lead === projectLead(state) && c.agent === c.lead && c.models.length)) return;
  const now = c.agent ? await data.get("room.answering", { thread, agent: projectLead(state) }).catch(() => c.agent) : undefined;
  if (state.view?.thread.id === thread && (!c.agent || now !== c.agent)) await readBrain(data, state, redraw);
}

/** The menu opens on the account in use. How much of each account's limit is used is asked then, and not waited for. */
export async function openAi(data: SurfaceData, state: RoomState, redraw: () => void): Promise<void> {
  const thread = state.view?.thread.id;
  const agent = whose(state);
  state.ai = { open: state.account, lists: {}, used: {} };
  if (!thread) return;
  const menu = state.ai;
  await Promise.all(
    (state.composer?.accounts ?? []).map(async (a) => {
      const used = (await data.get("room.ai.used", { thread, agent, account: a.id }).catch(() => null)) as { pct: number; resetsAt?: number } | null;
      if (!used || state.ai !== menu) return;
      menu.used[a.id] = used;
      if (a.id === state.account) state.accountUsed = { account: a.id, ...used };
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
  const agent = whose(state);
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
    await data.act("room.brain.set", { thread, agent, lead: projectLead(state), model, ...(account ? { account } : {}), ...(provider ? { provider } : {}) });
  } finally {
    await readBrain(data, state, redraw);
  }
}


/** One press picks how hard the model thinks in this chat, and nothing else: written for this chat only, then read back from the server. */
export async function chooseEffort(data: SurfaceData, state: RoomState, effort: string, redraw: () => void): Promise<void> {
  const thread = state.view?.thread.id;
  const agent = whose(state);
  const model = state.composer?.models.find((m) => m.id === state.model);
  if (!isEffort(effort) || !model || !levelsOf(model).includes(effort)) return;
  state.effort = effort;
  redraw();
  if (!thread) return;
  try {
    await data.act("room.brain.set", {
      thread,
      agent,
      lead: projectLead(state),
      model: model.id,
      ...(state.account ? { account: state.account } : {}),
      ...(model.provider ? { provider: model.provider } : {}),
      effort,
    });
  } finally {
    await readBrain(data, state, redraw);
  }
}
