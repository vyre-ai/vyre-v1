// The smallest surface that keeps the contract: a template for a lane, and what the harness and V2Surface tests mount. Not shipped to people.
import { esc, setText } from "../../esc.ts";
import type { Surface, SurfaceCtx } from "../../surface.ts";

interface Item {
  id: string;
  title: string;
  who: string;
}

export function mount(el: HTMLElement, ctx0: SurfaceCtx): Surface {
  let ctx = ctx0;
  let items: Item[] = [];
  const root = document.createElement("div");
  root.className = "v2-demo";
  el.appendChild(root);

  const draw = (): void => {
    root.dataset["view"] = ctx.view;
    root.innerHTML = `<h2 class="dm-h"></h2><ul class="dm-l">${items
      .map(
        (i) =>
          `<li class="dm-r" data-id="${esc(i.id)}"><button type="button" aria-label="Open ${esc(i.title)}" title="Open ${esc(i.title)}"><b>${esc(i.title)}</b><span class="dim">${esc(i.who)}</span></button></li>`,
      )
      .join(
        "",
      )}</ul><button type="button" class="dm-add" aria-label="Add" title="Add">Add</button><button type="button" class="dm-pick" aria-label="Attach a file" title="Attach a file">Attach</button>`;
    setText(root.querySelector(".dm-h")!, `Demo ${ctx.view || "list"}`);
  };
  const onClick = (e: Event): void => {
    const t = e.target as HTMLElement;
    const row = t.closest<HTMLElement>(".dm-r");
    if (row) return void ctx.onOpen({ kind: "item", id: row.dataset["id"] ?? "" });
    if (t.closest(".dm-pick"))
      return void ctx.pickFile({ accept: ".txt" }).then(
        (files) => files && ctx.onAction({ type: "picked", names: files.map((f) => f.name) }),
        (err: unknown) =>
          ctx.onAction({
            type: "failed",
            what: "pickFile",
            sentence: err instanceof Error ? err.message : "Couldn't choose a file.",
          }),
      );
    if (t.closest(".dm-add")) void ctx.data.act("items.add", { title: "New item" });
  };
  root.addEventListener("click", onClick);
  let off = ctx.data.watch("items.list", {}, (v) => {
    items = (v as Item[] | null) ?? [];
    draw();
    ctx.onAction({ type: "count", n: items.length });
  });
  draw();

  return {
    update(next) {
      ctx = { ...ctx, ...next };
      if (next.data) {
        off();
        off = ctx.data.watch("items.list", {}, (v) => {
          items = (v as Item[] | null) ?? [];
          draw();
        });
      }
      root.dataset["theme"] = ctx.theme;
      draw();
    },
    say(text) {
      if (!text.trim()) return false;
      void ctx.data.act("items.add", { title: text.trim() });
      return true;
    },
    hint: () => "Add an item",
    unmount() {
      off();
      root.removeEventListener("click", onClick);
      root.remove();
    },
  };
}
