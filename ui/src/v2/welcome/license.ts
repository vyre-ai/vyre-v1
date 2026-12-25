// Step 3b, the license: only for a server or a company that has none. One field and "Later". The server says what a code is worth, in its own words.
import { esc as E } from "../start/esc.ts";
import type { Step, StepCtx } from "./types.ts";

/** The server's own shape of a code (host/src/license-activate.ts), and its words for one that is not. */
const SHAPE = /^[A-Za-z0-9-]{16,64}$/;
const BAD_CODE = "That does not look like a license code. Check it and try again.";
const FILE_MAX = 16384;

type File_ = Blob & { text(): Promise<string> };
type Target = { dataset?: Record<string, string>; value?: string; files?: ArrayLike<File_> | null; closest?(s: string): Target | null };
type Ev = { target: Target; key?: string };

export const licenseStep: Step = {
  key: "license",
  open(c: StepCtx) {
    const call = c.call;
    // One person on their own computer never sees a word about licenses (team/v1/LICENSING.md).
    if (!call || (c.env.place === "this computer" && c.facts.company === undefined)) { c.done(); return; }
    let typed = "", busy = false;

    function show(notice: string, sends: string): void {
      c.head("Enter your license code.");
      c.floor.innerHTML = "";
      c.under.innerHTML = `<p class="hint">${E(notice)}</p>` + // standard-ok: every value from the server is escaped
        `<div class="wl-pw"><input data-k="code" type="password" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="License code" aria-label="License code"></div>` +
        `<p class="hint" role="alert" data-r="err"></p><p class="hint" data-r="file" hidden>If Vyre sent you a license file, <label class="wl-pick">choose it here<input type="file" data-k="file" accept=".lic,.txt" hidden></label>.</p>` +
        `<div class="act"><button type="button" class="go" data-a="go">Activate</button><button type="button" class="lk" data-a="later">Later</button></div>${sends ? `<p class="hint">${E(sends)}</p>` : ""}`;
    }
    const say = (line: string): void => { const p = c.under.querySelector("[data-r=err]"); if (p) p.textContent = line; };
    function send(cap: string, input: unknown): void {
      busy = true;
      say("");
      call!(cap, input).then(
        () => { busy = false; if (!c.signal.aborted) c.done(); },
        (e: { code?: string; message?: string; sentence?: string } | null) => {
          busy = false;
          if (c.signal.aborted) return;
          say(e?.sentence || e?.message || "That did not work. Try again.");
          // offline: a file is the other way
          const f = c.under.querySelector("[data-r=file]") as unknown as { hidden: boolean } | null;
          if (f && (e?.code === "provider.network" || e?.code === "unreachable")) f.hidden = false;
        },
      );
    }
    function activate(): void {
      const code = typed.trim();
      if (busy || !code) return;
      if (!SHAPE.test(code)) { say(BAD_CODE); return; }
      send("license.activate", { code });
    }
    async function file(f: File_ | undefined): Promise<void> {
      if (busy || !f) return;
      const text = f.size > FILE_MAX ? "" : await f.text().catch(() => "");
      if (text.length < 2 || text.length > FILE_MAX) { say("That is not a license file. Choose the one Vyre sent you."); return; }
      send("license.install", { file: text });
    }

    const on = (type: string, f: (e: Ev) => void): void => c.under.addEventListener(type, f as unknown as EventListener, { signal: c.signal });
    on("click", (e) => {
      const a = e.target.closest?.("[data-a]")?.dataset?.a;
      if (a === "go") activate();
      else if (a === "later") c.later();
    });
    on("input", (e) => { if (e.target.dataset?.k === "code") typed = e.target.value ?? ""; });
    on("keydown", (e) => { if (e.key === "Enter" && e.target.dataset?.k === "code") activate(); });
    on("change", (e) => { if (e.target.dataset?.k === "file") void file(e.target.files?.[0]); });

    call("license.status", {}).then(
      (s) => {
        if (c.signal.aborted) return;
        const st = s as { state?: string; notice?: string; sends?: string } | null;
        if (st?.state !== "none" && st?.state !== "lapsed") { c.done(); return; }
        show(st.state === "lapsed" && st.notice ? st.notice : "Type the code Vyre sent you.", st.sends ?? "");
      },
      // an answer that never came is not a reason to stop a person at the door: Settings asks again
      (e: unknown) => { globalThis.reportError?.(e); if (!c.signal.aborted) c.done(); },
    );
  },
};
