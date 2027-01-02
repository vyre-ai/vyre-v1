// Compute Manager, "Internet address" (731): the one proxy every agent computer goes out through. Whoever administers the Space pastes it; what is read back never holds the login.
import type { SurfaceCtx } from "../surface.ts";
import { esc } from "../esc.ts";
import { mintUuid } from "../../../../lib/ids.ts";
import type { InternetSetting } from "./queries.ts";

const AGAIN = 30_000;
const NOT_COVERED = "Not covered: computers and servers you added. Programs that do not speak web, such as ssh, cannot connect while it is on.";

export interface InternetView {
  got: InternetSetting;
  editing: boolean;
  busy: "" | "save" | "test" | "off";
  said: { ok: boolean; line: string } | null;
}

export function internetHtml({ got, editing, busy, said }: InternetView): string {
  // a person who cannot change it has nothing to read while it is off
  if (!got.on && !got.canChange) return "";
  const off = busy ? " disabled" : "";
  const title = `<h2>Internet address</h2>`;
  const note = (line: string): string => `<p class="cm-note">${esc(line)}</p>`;
  const wrong = (line: string): string => `<p class="cm-refused" role="alert">${esc(line)}</p>`;
  const answer = said ? (said.ok ? note(said.line) : wrong(said.line)) : "";
  if (editing)
    return `${title}${note("Paste the address of a proxy, with its name and password. They are kept in the Vault, and no agent can read them.")}<form class="cm-form"><input data-k="net-address" name="address" type="password" aria-label="Internet address" placeholder="http://name:password@host:port" autocomplete="off" spellcheck="false"><button class="cm-again cm-net-save" data-k="net-save"${off}>${busy === "save" ? "Saving" : "Save"}</button><button type="button" class="cm-again" data-k="net-quit"${off}>Cancel</button></form>${answer}${note(NOT_COVERED)}`;
  if (!got.on)
    return `${title}${note("Agents go out from this server\x27s own address.")}<div class="cm-set"><button class="cm-again" data-k="net-edit">Set an internet address</button></div>${answer}`;
  const where = `Agents go out through ${got.address ?? "your proxy"}${got.hasLogin ? ". Its login is saved" : ""}.`;
  const acts = got.canChange
    ? `<div class="cm-set"><button class="cm-again" data-k="net-edit"${off}>Change</button><button class="cm-again" data-k="net-test"${off}>${busy === "test" ? "Testing" : "Test"}</button><button class="cm-again" data-k="net-off"${off}>Turn off</button></div>`
    : "";
  return `${title}${note(where)}${got.problem ? wrong(got.problem) : ""}${acts}${answer}${got.canChange ? note(NOT_COVERED) : ""}`;
}

export function mountInternet(el: HTMLElement, first: SurfaceCtx): { update(ctx: SurfaceCtx): void; unmount(): void } {
  let ctx = first,
    alive = true;
  let stop: () => void = () => {};
  let view: InternetView | null = null;

  const draw = (): void => {
    const html = view ? internetHtml(view) : "";
    // written only when it changed, so what is being typed stays
    if (!alive || el.dataset["h"] === html) return;
    const typed = el.querySelector("input")?.value ?? "";
    el.dataset["h"] = html;
    el.innerHTML = html; // standard-ok: every value in it goes through esc()
    const input = el.querySelector("input");
    if (input) input.value = typed;
  };

  async function load(): Promise<void> {
    stop();
    const got = (await (ctx.data.get("compute.internet", {}) as Promise<InternetSetting | null>).catch(() => "failed" as const)) as InternetSetting | null | "failed";
    if (!alive) return;
    // a later look that fails keeps what is on the screen
    if (got !== "failed") view = got ? { editing: false, busy: "", said: null, ...view, got } : null;
    draw();
    stop = ctx.later(AGAIN, () => void load());
  }

  async function run(busy: "save" | "test" | "off", typed = ""): Promise<void> {
    const v = view;
    if (!v || v.busy) return;
    Object.assign(v, { busy, said: null });
    draw();
    try {
      if (busy === "test") {
        const t = (await ctx.data.act("compute.internet.test", {})) as { ok: boolean; line: string };
        v.said = { ok: t.ok, line: t.line };
      } else {
        const idempotencyKey = mintUuid(ctx.now());
        v.got = (busy === "save"
          ? await ctx.data.act("compute.internet.set", { address: typed, idempotencyKey })
          : await ctx.data.act("compute.internet.off", { idempotencyKey })) as InternetSetting;
        v.editing = false;
      }
    } catch (e) {
      v.said = { ok: false, line: (e as { sentence?: string }).sentence ?? (busy === "test" ? "It could not be tested." : "It could not be changed.") };
    }
    v.busy = "";
    draw();
  }

  el.onclick = (e) => {
    // the page around it has its own presses
    e.stopPropagation();
    const k = (e.target as Element).closest<HTMLButtonElement>("button")?.dataset["k"];
    if (!view || view.busy) return;
    if (k === "net-edit" || k === "net-quit") {
      Object.assign(view, { editing: k === "net-edit", said: null });
      draw();
      el.querySelector("input")?.focus();
    } else if (k === "net-test") void run("test");
    else if (k === "net-off") void run("off");
  };
  el.onsubmit = (e) => {
    e.preventDefault();
    e.stopPropagation();
    const typed = String(new FormData(e.target as HTMLFormElement).get("address") ?? "").trim();
    if (typed) void run("save", typed);
  };

  void load();
  return {
    update(next) {
      ctx = next;
    },
    unmount() {
      alive = false;
      stop();
      el.onclick = null;
      el.onsubmit = null;
      el.innerHTML = "";
    },
  };
}
