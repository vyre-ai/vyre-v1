// The face step: the person gives their first agent a face and a name. Arrows change the head and the body, dots the colour. It sleeps until it has an AI.
import { FEATURE_NAMES, MADE_COLOURS, SHAPE_NAMES, faceSeed, recipeOf } from "../../../../lib/faces.ts";
import type { Recipe } from "../../../../lib/faces.ts";
import { esc } from "../esc.ts";
import { COLOURS } from "../faces/shapes.ts";
import type { Call, FirstAgent, How, Step, StepCtx } from "./types.ts";
import { FIRST_FACE } from "./who.ts";

const arrow = (d: string): string => `<svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const LEFT = arrow("M12.5 4.5L7 10l5.5 5.5"), RIGHT = arrow("M7.5 4.5L13 10l-5.5 5.5");
const turnButton = (part: "shape" | "feature", by: 1 | -1): string =>
  `<button type="button" class="ar ${by < 0 ? "l" : "r"} ${part === "feature" ? "hd" : "bd"}" data-part="${part}" data-by="${by}" aria-label="${by < 0 ? "Previous" : "Next"} ${part === "feature" ? "head" : "body"}">${by < 0 ? LEFT : RIGHT}</button>`;
const FLOOR = turnButton("feature", -1) + turnButton("feature", 1) + turnButton("shape", -1) + turnButton("shape", 1);
/** The dots in the order of the rainbow, as drawn. The shared list keeps its own order, because that decides which face a seed becomes. */
const DOTS = ["coral", "tangerine", "honey", "peach", "lime", "moss", "mint", "lagoon", "sky", "rose", "berry", "stone"].filter((c) => MADE_COLOURS.includes(c));
const big = (s: string): string => s[0]!.toUpperCase() + s.slice(1);
const UNDER =
  `<input class="nm" placeholder="Name" maxlength="14" autocomplete="off" spellcheck="false" aria-label="Name">` +
  `<div class="dots" role="group" aria-label="Colour">${DOTS.map((c) => `<button type="button" data-colour="${c}" title="${big(c)}" aria-label="${big(c)}"><i style="background:${COLOURS[c]!.body}"></i></button>`).join("")}</div>` +
  `<p class="hint" role="alert" hidden></p><div class="act"><button type="button" class="go"></button><button type="button" class="lk" data-any>Surprise me</button></div>`;

const pick = (list: readonly string[]): string => list[crypto.getRandomValues(new Uint32Array(1))[0]! % list.length]!;
/** Names Surprise me can give. A name the person typed stays. */
const NAMES = ["Nico", "Milo", "Nova", "Pip", "Remy", "Ada", "Bo", "Kit", "Lumi", "Rio", "Tavi", "Wren"];
/** Any other face than this one. */
function another(r: Recipe): Recipe {
  const x: Recipe = { shape: pick(SHAPE_NAMES), colour: pick(MADE_COLOURS), feature: pick(FEATURE_NAMES) };
  return faceSeed(x) === faceSeed(r) ? { ...x, shape: SHAPE_NAMES[(SHAPE_NAMES.indexOf(x.shape) + 1) % SHAPE_NAMES.length]! } : x;
}

const rec = (v: unknown): Record<string, unknown> => (v && typeof v === "object" ? (v as Record<string, unknown>) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** The agent this person has already gets the name and the face; only a person who has none gets a new one, so nobody ends up with two. Either way it is then their Chief of Staff. */
export async function giveFace(call: Call, how: How, want: { id: string; name: string; face: string }, key: string, keep: (id: string) => void = () => {}): Promise<FirstAgent> {
  const { name, face } = want;
  let id = want.id;
  if (!id) {
    const me = str(rec(rec(await call("identity.whoami", {}))["principal"])["id"]);
    id = str(rec(await call("agents.assistant_of", { personId: me }))["agentId"]);
  }
  // someone who was here before keeps what their Assistant is for
  const role = how === "have" ? {} : { role: "Chief of Staff" };
  const answer = id
    ? await call("agents.update", { agentId: id, patch: { name, face, ...role } })
    : // "me": an agent an owner makes is everyone in the company's unless it says otherwise, and this one hears private things
      await call("agents.create", { name, face, role: "Chief of Staff", sharing: "me", idempotencyKey: key });
  const made = str(rec(rec(answer)["agent"])["agentId"]) || id;
  if (!made) throw new Error("The answer names no agent.");
  keep(made); // a press after a refusal below changes this agent and does not make another
  await call("agents.set_chief", { agentId: made });
  return { id: made, name, face };
}

/** The agent this person named before, on any device. A chosen face starts with "f."; the one an agent is born with does not. */
async function named(call: Call): Promise<FirstAgent | null> {
  const me = str(rec(rec(await call("identity.whoami", {}))["principal"])["id"]);
  const agentId = str(rec(await call("agents.assistant_of", { personId: me }))["agentId"]);
  if (!agentId) return null;
  const a = rec(rec(await call("agents.get", { agentId }))["agent"]);
  const face = str(a["face"]), name = str(a["name"]);
  return name && face.startsWith("f.") ? { id: agentId, name, face } : null;
}

/** What a person reads when it was not saved. A name that can not be used is the server's own sentence; anything else is not theirs to solve. */
function sentence(e: unknown, name: string): string {
  const { code, message } = e as { code?: unknown; message?: unknown };
  const said = str(message);
  if (code === "validation.duplicate" || (code === "validation.bad_input" && /already exists/.test(said))) return `The name ${name} is taken. Try another one.`;
  if ((code === "validation.bad_input" || code === "validation.precondition_failed") && said) return said;
  return code === "network" ? "Couldn\u2019t reach Vyre. Try again." : "That was not saved. Try again.";
}

function ask(c: StepCtx): void {
    const was = c.facts.agent;
    let r = recipeOf(was?.face ?? FIRST_FACE), busy = false, tried = "", key = "", mine = was?.id ?? "";
    if (c.facts.how === "have") c.head(c.facts.name ? `Welcome back, ${c.facts.name}.` : "Welcome back.", "Your Chief of Staff gets a face and a name.");
    else c.head("Meet your Chief of Staff.", "Make it yours.");
    c.floor.innerHTML = FLOOR; // standard-ok: our own fixed markup
    c.under.innerHTML = UNDER; // standard-ok: our own fixed markup
    const q = <T extends HTMLElement>(s: string): T => c.under.querySelector<T>(s)!;
    const input = q<HTMLInputElement>(".nm"), go = q<HTMLButtonElement>(".go"), hint = q(".hint");
    const name = (): string => input.value.trim().replace(/\s+/g, " ");
    const tell = (line: string): void => {
      hint.hidden = !line;
      hint.innerHTML = esc(line); // standard-ok: escaped
    };
    const draw = (play?: "pop" | "wake"): void => {
      c.who(c.facts.awake ? "awake" : "resting", play, faceSeed(r));
      for (const b of Array.from(c.under.querySelectorAll<HTMLElement>("[data-colour]"))) b.setAttribute("aria-pressed", String(b.dataset["colour"] === r.colour));
    };
    const words = (): void => {
      go.disabled = busy || !name();
      go.textContent = name() ? `Hello, ${name()}` : "Give it a name";
    };
    const turn = (to: Recipe): void => {
      if (busy) return;
      r = to;
      draw("pop");
    };
    const save = async (): Promise<void> => {
      const call = c.call, want = { id: mine, name: name(), face: faceSeed(r) };
      if (busy || !want.name) return;
      busy = true;
      input.readOnly = true;
      tell("");
      words();
      // the same press again after a lost answer is the same agent
      if (tried !== JSON.stringify(want)) {
        tried = JSON.stringify(want);
        key = crypto.getRandomValues(new Uint32Array(4)).join("-"); // randomUUID is missing where the server has no https
      }
      try {
        if (!call) throw new Error("There is no account yet.");
        c.done({ agent: await giveFace(call, c.facts.how, want, key, (id) => { mine = id; }) });
      } catch (e) {
        busy = false;
        input.readOnly = false;
        tell(sentence(e, want.name));
        words();
        if (!c.signal.aborted) input.focus();
      }
    };

    let had = Boolean(was?.name), given = "";
    // a new face, and a name with it where the person has not typed one
    const surprise = (): void => {
      if (busy) return;
      if (!name() || input.value === given) {
        input.value = given = pick(NAMES.filter((n) => n !== input.value && n !== c.facts.name));
        had = true;
        tell("");
        words();
      }
      turn(another(r));
    };

    const on = { signal: c.signal };
    c.floor.addEventListener("click", (e) => {
      const b = (e.target as Element).closest<HTMLElement>("[data-part]");
      if (!b) return;
      const part = b.dataset["part"] === "shape" ? "shape" : "feature", list = part === "shape" ? SHAPE_NAMES : FEATURE_NAMES;
      turn({ ...r, [part]: list[(list.indexOf(r[part]) + Number(b.dataset["by"]) + list.length) % list.length]! });
    }, on);
    c.under.addEventListener("click", (e) => {
      const b = (e.target as Element).closest<HTMLElement>("button");
      if (!b) return;
      if (b === go) void save();
      else if (b.dataset["colour"]) turn({ ...r, colour: b.dataset["colour"] });
      else surprise();
    }, on);
    input.addEventListener("input", () => {
      const has = name() !== "";
      if (has && !had) draw("wake");
      had = has;
      tell("");
      words();
    }, on);
    input.addEventListener("keydown", (e) => {
      if (e.key === "Enter" && !e.isComposing) void save();
    }, on);
    input.value = was?.name ?? "";
    draw();
    words();
    if (innerWidth > 560) input.focus({ preventScroll: true }); // on a phone the keyboard would cover the face
}

export const face: Step = {
  key: "face",
  open(c) {
    const call = c.call;
    if (c.facts.agent?.id || !call) return ask(c);
    // nothing is shown to press until the server has said whether there is a name already
    named(call).then(
      (agent) => {
        if (c.signal.aborted) return;
        if (agent) c.done({ agent });
        else ask(c);
      },
      () => { if (!c.signal.aborted) ask(c); }, // the page as it is: saving asks the server again
    );
  },
};
