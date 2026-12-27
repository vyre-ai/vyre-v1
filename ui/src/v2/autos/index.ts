// Automations: everything that happens by itself, by the agent who keeps it. A row opens that automation's own page. All state is inside mount().
import { shape } from "../shape.ts";
import type { Surface, SurfaceCtx } from "../surface.ts";
import { esc } from "../esc.ts";
import { fileBox } from "../view/file-box.ts";
import { listHtml } from "./list.ts";
import type { Auto, Keeper } from "./queries.ts";
import { NO_AGENT_LINE } from "../../../../lib/agent-kind.ts";

type List = { rows: Auto[]; total: number };

export function mount(el: HTMLElement, ctx0: SurfaceCtx): Surface & { say(t: string): boolean; hint(): string } {
  let ctx = ctx0;
  let gone = false;
  let list: List | null = null;
  let keepers: Keeper[] = [];
  let people = new Map<string, string>();
  let failed = false;
  const open = new Set<string>();
  let note = "";
  let sent = 0;
  const ac = new AbortController();
  const offs: (() => void)[] = [];

  el.classList.add("v2", "v2-autos");

  const HINT = "Every Monday, ... or when this happens, ...";
  /* a phone shows this page full window, with no box around it: the page brings its own */
  const box = fileBox((text) => say(text), "Say what should happen, and when");
  const say = (text: string): boolean => {
    const t = text.trim();
    if (!t) return false;
    void tell(t);
    return true;
  };

  const body = (): string => {
    if (failed) return `<p class="note">Automations could not be read. <button class="lk" data-a="retry">Try again</button></p>`;
    if (!list) return `<h1>Automations</h1>${shape("rows", 5)}`;
    if (!list.rows.length) return `<h1>Nothing runs by itself yet.</h1><p class="sub">Say what should happen, and when. For example: every Monday, send me last week's numbers.</p>`;
    return listHtml(list.rows, keepers, people, open, list.total, ctx.now());
  };
  const draw = (): void => {
    if (gone) return;
    el.dataset["theme"] = ctx.theme;
    const active = el.ownerDocument.activeElement as HTMLElement | null;
    const had = active && el.contains(active) ? `${active.dataset["a"]}|${active.dataset["id"] ?? active.dataset["k"] ?? ""}` : "";
    const top = el.scrollTop;
    const said = note ? `<p class="note" role="alert">${esc(note)}</p>` : "";
    const typing = box.typing();
    el.innerHTML = `<div class="col"><p class="top"><button class="lk0" data-a="team">See team</button></p>${said}${body()}</div>`; // standard-ok: every value from data goes through esc()
    el.classList.toggle("boxed", ctx.ownBox === true);
    box.place(el, ctx.ownBox === true, typing);
    el.scrollTop = top;
    if (had) Array.from(el.querySelectorAll<HTMLElement>("[data-a]")).find((x) => `${x.dataset["a"]}|${x.dataset["id"] ?? x.dataset["k"] ?? ""}` === had)?.focus({ preventScroll: true });
  };

  /* A sentence about what should happen is the assistant's to build: it drafts it, and the person accepts it there. */
  const tell = async (text: string): Promise<void> => {
    note = "";
    try {
      const me = (await ctx.data.get("autos.assistant")) as { id: string; name: string } | null;
      if (!me) {
        note = NO_AGENT_LINE;
        box.back(text);
        return draw();
      }
      const { threadId } = (await ctx.data.act("autos.main", { agentId: me.id })) as { threadId: string };
      await ctx.data.act("autos.say", { threadId, text: `Set up an automation for me: ${text}`, key: `autos:${ctx.now()}:${++sent}` });
      if (!gone) ctx.onOpen({ kind: "chat", id: threadId, title: me.name });
    } catch {
      note = "That was not sent. Try again.";
      /* the words go back where they were typed */
      if (!box.back(text)) ctx.onAction({ type: "unsent", text });
      draw();
    }
  };

  const load = async (): Promise<void> => {
    failed = false;
    try {
      const [l, k, who] = await Promise.all([ctx.data.get("autos.list"), ctx.data.get("autos.keepers"), ctx.data.get("session.principals").catch(() => null)]);
      if (gone) return;
      list = l as List;
      keepers = (k as { keepers: Keeper[] }).keepers;
      people = new Map((Array.isArray(who) ? (who as { id: string; name: string }[]) : []).map((x) => [x.id, x.name]));
      draw();
      if (offs.length) return;
      offs.push(
        ctx.data.watch("autos.list", undefined, (v) => {
          list = v as List;
          draw();
        }),
        ctx.data.watch("autos.keepers", undefined, (v) => {
          keepers = (v as { keepers: Keeper[] }).keepers;
          draw();
        }),
      );
    } catch {
      failed = true;
      draw();
    }
  };

  el.addEventListener(
    "click",
    (e) => {
      const b = (e.target as HTMLElement).closest<HTMLElement>("[data-a]");
      if (!b || !el.contains(b)) return;
      const { a, id, k } = b.dataset;
      if (a === "open") ctx.onOpen({ kind: "loop", id: id ?? "" });
      else if (a === "agent") ctx.onOpen({ kind: "agent", id: id ?? "", title: keepers.find((x) => x.id === id)?.name ?? "" });
      else if (a === "team") ctx.onOpen({ kind: "team" });
      else if (a === "more") {
        open.add(k ?? "");
        const seen = b.parentElement?.querySelectorAll(".rw").length ?? 0;
        draw();
        /* the button is gone: the keyboard goes on at the first row it brought */
        const section = Array.from(el.querySelectorAll<HTMLElement>(".kr")).find((x) => x.dataset["k"] === k);
        section?.querySelectorAll<HTMLElement>(".rw")[seen]?.focus({ preventScroll: true });
      } else if (a === "retry") {
        draw();
        void load();
      }
    },
    { signal: ac.signal },
  );

  draw();
  void load();

  return {
    update(next) {
      ctx = { ...ctx, ...next };
      draw();
    },
    say,
    hint: () => HINT,
    unmount() {
      gone = true;
      offs.forEach((off) => off());
      ac.abort();
      el.innerHTML = "";
      el.classList.remove("v2", "v2-autos", "boxed");
    },
  };
}
