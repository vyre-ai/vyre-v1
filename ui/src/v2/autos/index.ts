// Automations: everything that happens by itself, by the agent who keeps it. A row opens that automation's own page. All state is inside mount().
import { shape } from "../shape.ts";
import type { Surface, SurfaceCtx } from "../surface.ts";
import { esc } from "../esc.ts";
import { fileBox } from "../view/file-box.ts";
import { foundHtml, listHtml, suggestionHtml } from "./list.ts";
import { rowMenu } from "./menu.ts";
import type { Auto, Keeper, Suggestion } from "./queries.ts";
import { NO_AGENT_LINE } from "../../../../lib/agent-kind.ts";

type List = { rows: Auto[]; total: number };

export function mount(el: HTMLElement, ctx0: SurfaceCtx): Surface & { say(t: string): boolean; hint(): string } {
  let ctx = ctx0;
  let gone = false;
  let list: List | null = null;
  let keepers: Keeper[] = [];
  let people = new Map<string, string>();
  let failed = false;
  let offer: Suggestion | null = null;
  let chief: string | undefined;
  let busy = false;
  const open = new Set<string>();
  let note = "";
  let good = false;
  let find = "";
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

  const how = () => ({ keepers, people, open, now: ctx.now(), find, menu: menu.html });
  const body = (): string => {
    if (failed) return `<p class="note">Automations could not be read. <button class="lk" data-a="retry">Try again</button></p>`;
    if (!list) return `<h1>Automations</h1>${shape("rows", 5)}`;
    const card = suggestionHtml(offer, keepers.find((k) => k.id === chief)?.face);
    if (!list.rows.length) return `<h1>Nothing runs by itself yet.</h1><p class="sub">Say what should happen, and when. For example: every Monday, send me last week's numbers.</p>${card}`;
    return listHtml(list.rows, keepers, people, open, list.total, ctx.now(), find, menu.html, card);
  };
  const draw = (): void => {
    if (gone) return;
    el.dataset["theme"] = ctx.theme;
    const active = el.ownerDocument.activeElement as HTMLElement | null;
    const had = active && el.contains(active) ? `${active.dataset["a"]}|${active.dataset["id"] ?? active.dataset["k"] ?? ""}` : "";
    const top = el.scrollTop;
    const said = note ? `<p class="note said" role="${good ? "status" : "alert"}">${esc(note)}</p>` : "";
    /* typing in the search or the new name goes on where it was */
    const caret = active instanceof HTMLInputElement && had ? [active.selectionStart, active.selectionEnd] : null;
    const typing = box.typing();
    el.innerHTML = `<div class="col">${said}${body()}</div>`; // standard-ok: every value from data goes through esc()
    el.classList.toggle("boxed", ctx.ownBox === true);
    box.place(el, ctx.ownBox === true, typing);
    el.scrollTop = top;
    if (had) Array.from(el.querySelectorAll<HTMLElement>("[data-a]")).find((x) => `${x.dataset["a"]}|${x.dataset["id"] ?? x.dataset["k"] ?? ""}` === had)?.focus({ preventScroll: true });
    const now = el.ownerDocument.activeElement;
    if (caret && now instanceof HTMLInputElement) now.setSelectionRange(caret[0] ?? null, caret[1] ?? null);
  };

  const menu = rowMenu({
    el,
    ctx: () => ctx,
    row: (id) => list?.rows.find((x) => x.id === id),
    draw: () => draw(),
    said: (text, ok) => {
      note = text;
      good = ok;
      draw();
    },
    signal: ac.signal,
  });

  /* A sentence about what should happen is the assistant's to build: it drafts it, and the person accepts it there. */
  const tell = async (text: string): Promise<void> => {
    note = "";
    good = false;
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

  /* the setup session starts first: one that cannot start keeps the offer instead of using it up */
  const setUp = async (): Promise<void> => {
    const o = offer;
    if (!o || busy) return;
    busy = true;
    note = "";
    good = false;
    try {
      const me = (await ctx.data.get("autos.assistant")) as { id: string; name: string } | null;
      if (!me) {
        note = NO_AGENT_LINE;
        return draw();
      }
      const { text } = (await ctx.data.act("autos.suggestion.opening", { itemId: o.itemId, agentId: me.id })) as { text: string };
      const { threadId } = (await ctx.data.act("autos.main", { agentId: me.id })) as { threadId: string };
      await ctx.data.act("autos.say", { threadId, text, key: `autos:${ctx.now()}:${++sent}` });
      offer = null;
      await ctx.data.act("autos.suggestion.yes", { itemId: o.itemId }).catch(() => null);
      if (!gone) ctx.onOpen({ kind: "chat", id: threadId, title: me.name });
      draw();
    } catch (e) {
      note = (e as { sentence?: string }).sentence ?? "That did not start. Try again.";
      draw();
    } finally {
      busy = false;
    }
  };
  const notNow = async (): Promise<void> => {
    const o = offer;
    if (!o || busy) return;
    busy = true;
    try {
      await ctx.data.act("autos.suggestion.no", { itemId: o.itemId });
      offer = null;
      note = "";
    } catch {
      note = "That was not saved. Try again.";
      good = false;
    } finally {
      busy = false;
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
      /* an offer is never waited for, and never shown as an error */
      void Promise.all([ctx.data.get("autos.suggestion"), ctx.data.get("autos.assistant")]).then(
        ([s, me]) => {
          offer = s as Suggestion | null;
          chief = (me as { id: string } | null)?.id;
          draw();
        },
        () => null,
      );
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
      const hit = (e.target as HTMLElement).closest<HTMLElement>("[data-a]");
      /* asked before the menu is put away: that redraws, and the pressed thing is no longer in the page */
      const b = hit && el.contains(hit) ? hit : null;
      menu.outside(e.target as HTMLElement);
      if (!b) return;
      const { a, id, k } = b.dataset;
      if (a === "menu" || a?.startsWith("m-")) menu.press(a, id ?? "");
      else if (a === "open") ctx.onOpen({ kind: "loop", id: id ?? "" });
      else if (a === "agent") ctx.onOpen({ kind: "agent", id: id ?? "", title: keepers.find((x) => x.id === id)?.name ?? "" });
      else if (a === "sg-yes") void setUp();
      else if (a === "sg-no") void notNow();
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

  /* only the rows are redrawn, so the search box is never taken from under the person */
  el.addEventListener(
    "input",
    (e) => {
      const t = e.target as HTMLInputElement;
      const found = el.querySelector(".found");
      if (t.dataset["a"] !== "find" || !list || !found) return;
      find = t.value;
      found.innerHTML = foundHtml(list.rows, how()); // standard-ok: every value from data goes through esc()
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
