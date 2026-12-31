// A row's own menu: rename, make a copy, pause or turn on, run now, delete. The server has the last word on each.
import { esc } from "../esc.ts";
import { picksAWord } from "../keys.ts";
import { heldPress } from "../files/press.ts";
import type { SurfaceCtx } from "../surface.ts";
import type { Auto, Queries } from "./queries.ts";

type Can = Queries["autos.one"]["out"];
/** can: what the server said of this one; null when it will not show it (its name is hidden): then only stopping and deleting are left. */
type Open = { id: string; step: "list" | "rename" | "delete"; can: Can | null; me: string; typed: string };
type Deps = {
  el: HTMLElement;
  ctx: () => SurfaceCtx;
  row: (id: string) => Auto | undefined;
  draw: () => void;
  said: (text: string, good: boolean) => void;
  signal: AbortSignal;
};

const item = (a: string, id: string, label: string): string => `<button role="menuitem" data-a="${a}" data-id="${esc(id)}">${label}</button>`;

function lines(a: Auto, m: Open): string {
  const may = m.can ? m.can.canEdit : true;
  const theirs = m.can?.kind === "personal" && m.me !== "" && m.can.ownerId !== m.me;
  return [
    m.can && may ? item("m-rename", a.id, "Rename") : "",
    m.can ? item("m-copy", a.id, "Make a copy") : "",
    !may ? "" : a.status === "on" ? item("m-pause", a.id, "Pause") : m.can ? item("m-on", a.id, "Turn on") : "",
    m.can && a.status !== "draft" && !theirs ? item("m-run", a.id, "Run now") : "",
    may ? item("m-ask", a.id, "Delete") : "",
  ].join("");
}

export function rowMenu(d: Deps) {
  let open: Open | null = null;
  let asked = 0;

  const dots = (id: string): HTMLElement | undefined => Array.from(d.el.querySelectorAll<HTMLElement>('[data-a="menu"]')).find((x) => x.dataset["id"] === id);
  const firstIn = (): void => d.el.querySelector<HTMLElement>(".mn7 input, .mn7 [role=menuitem], .mn7 [data-a=m-no]")?.focus();
  /** back: the keyboard goes to the row the menu came from. */
  const close = (back: boolean): void => {
    asked++;
    if (!open) return;
    const { id } = open;
    open = null;
    d.draw();
    if (back) dots(id)?.focus({ preventScroll: true });
  };
  const show = async (id: string): Promise<void> => {
    if (open?.id === id) return;
    close(false);
    const n = ++asked;
    const data = d.ctx().data;
    const [can, me] = await Promise.all([
      data.get("autos.one", { id }).then((x) => x as Can, () => null),
      data.get("session.me").then((x) => (x as { id?: string } | null)?.id ?? "", () => ""),
    ]);
    if (n !== asked || d.signal.aborted) return;
    open = { id, step: "list", can, me, typed: "" };
    d.draw();
    firstIn();
  };

  const send = async (name: string, input: unknown, done = ""): Promise<void> => {
    d.said("", true);
    try {
      await d.ctx().data.act(name, input);
      if (!d.signal.aborted) d.said(done, true);
    } catch (e) {
      const why = (e as { sentence?: unknown }).sentence;
      if (!d.signal.aborted) d.said(typeof why === "string" && why ? why : "That did not work. Try again.", false);
    }
  };
  const rename = (): void => {
    if (!open) return;
    const { id, typed } = open;
    const name = typed.trim();
    if (!name) return;
    const same = name === d.row(id)?.name;
    close(true);
    if (!same) void send("autos.rename", { id, name });
  };

  const press = (a: string, id: string): void => {
    if (a === "menu") return void (open?.id === id ? close(true) : show(id));
    if (a === "m-no") return close(true);
    if (!open) return;
    if (a === "m-yes-name") return rename();
    if (a === "m-rename" || a === "m-ask") {
      open = { ...open, step: a === "m-rename" ? "rename" : "delete", typed: d.row(open.id)?.name ?? "" };
      d.draw();
      firstIn();
      d.el.querySelector<HTMLInputElement>(".mn7 input")?.select();
      return;
    }
    close(true);
    if (a === "m-copy") void send("autos.copy", { id }, "Made a copy. It is off until you turn it on.");
    else if (a === "m-pause" || a === "m-on") void send("autos.setEnabled", { id, enabled: a === "m-on" });
    else if (a === "m-run") void send("autos.runNow", { id }, "Started.");
    else if (a === "m-yes-delete") void send("autos.delete", { id });
  };

  const o = { signal: d.signal };
  d.el.addEventListener(
    "contextmenu",
    (e) => {
      const line = (e.target as HTMLElement).closest<HTMLElement>(".rl");
      if (!line || (e.target as HTMLElement).closest(".mn7")) return;
      e.preventDefault();
      void show(line.dataset["id"] ?? "");
    },
    o,
  );
  heldPress({ el: d.el, selector: ".rl .rw", later: (ms, f) => d.ctx().later(ms, f), fire: (row) => void show(row.dataset["id"] ?? ""), signal: d.signal });
  d.el.addEventListener(
    "input",
    (e) => {
      const t = e.target as HTMLInputElement;
      if (open && t.closest(".mn7")) open.typed = t.value;
    },
    o,
  );
  d.el.addEventListener(
    "keydown",
    (e) => {
      if (!open) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        return close(true);
      }
      const t = e.target as HTMLElement;
      if (t.matches(".mn7 input") && e.key === "Enter" && !picksAWord(e)) {
        e.preventDefault();
        return rename();
      }
      if (open.step !== "list") return;
      /* tabbing out goes on from the row */
      if (e.key === "Tab") return close(true);
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const all = Array.from(d.el.querySelectorAll<HTMLElement>(".mn7 [role=menuitem]"));
      const at = all.indexOf(t);
      all[(at + (e.key === "ArrowDown" ? 1 : all.length - 1)) % all.length]?.focus();
    },
    o,
  );

  return {
    press,
    /** A press somewhere else puts the menu away. */
    outside(target: HTMLElement): void {
      if (!target.closest(".mn7, [data-a=menu]")) close(false);
    },
    /** What hangs under one row: nothing, the menu, the new name, or the question before deleting. */
    html(a: Auto): string {
      const dot = `<button class="dots" data-a="menu" data-id="${esc(a.id)}" aria-haspopup="menu" aria-expanded="${open?.id === a.id}" aria-label="Actions for ${esc(a.name)}">\u22ef</button>`;
      if (open?.id !== a.id) return dot;
      const id = esc(a.id);
      if (open.step === "rename")
        return `${dot}<div class="mn7" role="dialog" aria-label="Rename"><input aria-label="Name" data-a="m-name" data-id="${id}" value="${esc(open.typed)}"><div class="two">${`<button data-a="m-yes-name" data-id="${id}">Rename</button><button data-a="m-no" data-id="${id}">Cancel</button>`}</div></div>`;
      if (open.step === "delete")
        return `${dot}<div class="mn7" role="alertdialog" aria-label="Delete"><p>Delete ${esc(a.name)}? ${a.status === "on" ? "It stops running and is taken off this list." : "It is taken off this list."}</p><div class="two"><button class="bad" data-a="m-yes-delete" data-id="${id}">Delete</button><button data-a="m-no" data-id="${id}">Cancel</button></div></div>`;
      const all = lines(a, open);
      return `${dot}<div class="mn7" role="menu" aria-label="Actions">${all || "<p>Nothing you can do with this one.</p>"}</div>`;
    },
  };
}
