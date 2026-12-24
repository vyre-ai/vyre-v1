// Bring your own agent: the line that lets a Claude Code join this Space, then the news that it has.
import { faceSeed } from "../../../../lib/faces.ts";
import { esc } from "../esc.ts";
import { face } from "./face.ts";
import type { SurfaceCtx } from "../surface.ts";
import { sentenceOf } from "./new.ts";
import type { Child } from "./new.ts";
import type { Member, Queries } from "./queries.ts";

const EVERY = 4000;
const GUEST = faceSeed({ shape: "square", colour: "honey", feature: "ears" });

export function mountJoin(box: HTMLElement, ctx: SurfaceCtx, o: { members: readonly Member[]; back(): void }): Child {
  const ac = new AbortController();
  const known = new Set(o.members.map((m) => m.id));
  let gone = false;
  let line = "";
  let error = "";
  let copied: "" | "yes" | "no" = "";
  let arrived: Member | null = null;
  let asking = false;
  let first = true;
  let cancel: () => void = () => undefined;

  function draw(focus?: string): void {
    if (gone) return;
    if (arrived) {
      const n = esc(arrived.name);
      box.innerHTML = `<div class="ask"><span class="slp">${face(arrived.face, 132, "awake")}</span><h1>${n} is here</h1><p class="cs">${n} has joined. Tag ${n}, hand over work, and find ${n} in the Forum, like anyone else here. ${n} sees what you allow here, nothing more.</p><div class="acts"><button class="b1" data-a="done">See the team</button></div></div>`; // standard-ok: n is esc(name), code is built from esc(), face() draws from a hash
    } else {
      const code = line
        ? `<button class="code" data-a="copy"><code>${esc(line)}</code><span>${copied === "yes" ? "Copied" : "Copy"}</span></button><p class="qt" role="status">${copied === "yes" ? "Waiting for it to say hello" : copied === "no" ? "It could not be copied. Select the line and copy it." : "Codex and other programs connect the same way."}</p>`
        : error
          ? `<p class="err" role="alert">${esc(error)}</p><div class="acts"><button class="b2" data-a="retry">Try again</button></div>`
          : `<p class="qt" role="status">Getting the line.</p>`;
      const asks = asking ? `<div class="wait" role="alert"><p>An app wants to join. Type the number it shows you.</p><a class="b1" href="/oauth/allow" target="_blank" rel="noopener">Type the number</a></div>` : "";
      box.innerHTML = `<div class="ask"><span class="slp">${face(GUEST, 132, "resting")}</span><h1>Bring your own agent</h1><p class="cs">Paste this line in the terminal where your agent lives. It asks you to sign in, then joins as itself.</p>${asks}${code}<div class="acts"><button class="b2" data-a="back">Back</button></div></div>`; // standard-ok: n is esc(name), code is built from esc(), face() draws from a hash
    }
    if (focus) box.querySelector<HTMLElement>(focus)?.focus();
  }

  async function readLine(): Promise<void> {
    error = "";
    draw();
    try {
      const a = (await ctx.data.get("team.join_line")) as Queries["team.join_line"]["out"] | null;
      if (a) line = a.claudeCode;
      else error = "The line to join could not be read.";
    } catch (e) {
      error = sentenceOf(e);
    }
    draw(line ? ".code" : undefined);
    // Home starts looking too, so the question shows there if the person walks away from this screen
    if (line) globalThis.dispatchEvent?.(new Event("vyre:listening"));
  }

  /** Is an app asking to join? Drawn only when that changes, so focus stays put. */
  async function ask(): Promise<void> {
    try {
      const a = (await ctx.data.get("team.waiting")) as Queries["team.waiting"]["out"] | null;
      const next = a?.asking === true;
      if (gone || arrived || next === asking) return;
      asking = next;
      draw();
    } catch { // standard-ok: a read that fails is tried again on the next tick
      // the sign-in page still leads to Allow
    }
  }

  /** Read the team again until an app that was not here before has joined. */
  async function look(): Promise<void> {
    await ask();
    try {
      const a = (await ctx.data.get("team.list")) as Queries["team.list"]["out"] | null;
      if (gone) return;
      if (a) {
        const fresh = first ? undefined : a.members.find((m) => m.outside && !known.has(m.id));
        for (const m of a.members) known.add(m.id);
        first = false;
        if (fresh) {
          arrived = fresh;
          return draw('[data-a="done"]');
        }
      }
    } catch { // standard-ok: a read that fails is tried again on the next tick
      // a read that fails is simply tried again
    }
    if (!gone) cancel = ctx.later(EVERY, () => void look());
  }

  box.addEventListener(
    "click",
    (e) => {
      const a = (e.target as Element).closest<HTMLElement>("[data-a]")?.dataset["a"];
      if (a === "back" || a === "done") o.back();
      else if (a === "retry") void readLine();
      else if (a === "copy") {
        const told = (how: "yes" | "no"): void => {
          copied = how;
          if (!arrived) draw(".code");
        };
        // writeText is absent outside a secure page
        Promise.resolve()
          .then(() => navigator.clipboard.writeText(line))
          .then(() => told("yes"), () => told("no"));
      }
    },
    { signal: ac.signal },
  );

  void readLine();
  void look();
  return {
    say: () => false,
    hint: () => "",
    unmount() {
      gone = true;
      cancel();
      ac.abort();
      box.replaceChildren();
    },
  };
}
